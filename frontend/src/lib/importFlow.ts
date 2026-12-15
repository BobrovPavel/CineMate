import type { ImportJob, ImportSource, ImportUnmatchedReason } from "./api";
import type { MessageKey } from "./i18n";

export const IMPORT_SOURCES: readonly ImportSource[] = ["imdb", "letterboxd"];

/** Same limit as the server (`cinemate.services.history_import.MAX_BYTES`). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** How often the progress is asked for while the job runs. */
export const POLL_MS = 1500;

/** Stop asking after this many polls (about five minutes). */
export const MAX_POLLS = 200;

export type ImportErrorKey = Extract<MessageKey, `import.error.${string}`>;

/** A file name the chosen service can produce; an unknown service accepts both. */
export function fileMatchesSource(name: string, source: ImportSource | null): boolean {
  const lower = name.toLowerCase();
  if (source === "imdb") return lower.endsWith(".csv");
  if (source === "letterboxd") return lower.endsWith(".zip") || lower.endsWith(".csv");
  return lower.endsWith(".csv") || lower.endsWith(".zip");
}

/** `<input accept>` for the service. */
export function acceptFor(source: ImportSource): string {
  return source === "imdb" ? ".csv,text/csv" : ".zip,.csv,application/zip,text/csv";
}

/** A message key when the file cannot be sent at all, otherwise `null`. */
export function checkFile(
  file: { name: string; size: number },
  source: ImportSource,
): ImportErrorKey | null {
  if (file.size === 0) return "import.error.empty";
  if (file.size > MAX_UPLOAD_BYTES) return "import.error.tooLarge";
  if (!fileMatchesSource(file.name, source)) return "import.error.wrongFile";
  return null;
}

/** The text for a failed upload, by HTTP status. */
export function uploadErrorKey(status: number | null): ImportErrorKey {
  if (status === 413) return "import.error.tooLarge";
  if (status === 422) return "import.error.wrongFile";
  if (status === 429) return "import.error.limit";
  if (status === 401) return "import.error.session";
  return "import.error.generic";
}

export function isFinished(job: Pick<ImportJob, "status">): boolean {
  return job.status === "done" || job.status === "failed";
}

/** 0–100 for the progress bar. */
export function progressPercent(job: Pick<ImportJob, "total" | "processed" | "status">): number {
  if (job.status === "done") return 100;
  if (job.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((job.processed / job.total) * 100)));
}

export type ImportSummary = {
  found: number;
  total: number;
  imported: number;
  alreadyRated: number;
  unmatched: number;
};

export function summarize(job: ImportJob): ImportSummary {
  return {
    found: job.found,
    total: job.total,
    imported: job.imported,
    alreadyRated: job.already_rated,
    unmatched: job.not_found,
  };
}

const REASON_KEYS: Record<ImportUnmatchedReason, MessageKey> = {
  not_found: "import.reason.not_found",
  ambiguous: "import.reason.ambiguous",
  no_year: "import.reason.no_year",
  tmdb_error: "import.reason.tmdb_error",
};

export function reasonKey(reason: ImportUnmatchedReason): MessageKey {
  return REASON_KEYS[reason];
}

/** "Title (2001)" or "Title" when the year is unknown. */
export function unmatchedLabel(item: { title: string | null; year: number | null }): string {
  const title = item.title?.trim() || "—";
  return item.year ? `${title} (${item.year})` : title;
}

/** How many unmatched titles are listed at most (the server sends the first 500). */
export const UNMATCHED_SHOWN = 100;

export function unmatchedPreview<T>(items: readonly T[], limit = UNMATCHED_SHOWN): T[] {
  return items.slice(0, limit);
}

export class ImportFailed extends Error {}

/**
 * Ask for the job until it is `done` or `failed`. Short network failures are tolerated
 * (three in a row end the wait); `onProgress` gets every answer.
 */
export async function pollImport(
  id: number,
  fetchJob: (id: number) => Promise<ImportJob>,
  onProgress: (job: ImportJob) => void,
  options: { signal?: AbortSignal; sleep?: (ms: number) => Promise<void> } = {},
): Promise<ImportJob> {
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let failures = 0;
  for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
    if (options.signal?.aborted) throw new DOMException("aborted", "AbortError");
    try {
      const job = await fetchJob(id);
      failures = 0;
      onProgress(job);
      if (isFinished(job)) return job;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      failures += 1;
      if (failures >= 3) throw e;
    }
    await sleep(POLL_MS);
  }
  throw new ImportFailed("timeout");
}

/** The profile has a way in already; unknown (the request failed) counts as saved: no offer. */
export function profileIsSaved(me: { saved?: boolean } | null): boolean {
  return me === null || me.saved !== false;
}
