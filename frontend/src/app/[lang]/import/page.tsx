"use client";

import { ChevronDown, FileUp, ShieldCheck } from "lucide-react";
import { AppLink } from "@/components/ui/AppLink";
import { useCallback, useEffect, useRef, useState } from "react";

import { useSavePromptText } from "@/components/SavePromptCard";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  ApiError,
  fetchImportJob,
  fetchMe,
  uploadImport,
  type ImportJob,
  type ImportSource,
} from "@/lib/api";
import { cx } from "@/lib/cx";
import {
  acceptFor,
  checkFile,
  IMPORT_SOURCES,
  pollImport,
  profileIsSaved,
  progressPercent,
  reasonKey,
  summarize,
  unmatchedLabel,
  unmatchedPreview,
  uploadErrorKey,
  type ImportErrorKey,
} from "@/lib/importFlow";
import { useHref, useT } from "@/lib/LocaleProvider";
import type { SavePromptReason } from "@/lib/savePrompt";
import { useSavePrompt } from "@/lib/useSavePrompt";

type Phase =
  | { name: "idle" }
  | { name: "uploading" }
  | { name: "matching"; job: ImportJob }
  | { name: "done"; job: ImportJob }
  | { name: "error"; key: ImportErrorKey };

export default function ImportPage() {
  const t = useT();
  const [source, setSource] = useState<ImportSource>("imdb");
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const savePrompt = useSavePrompt();

  useEffect(() => () => abortRef.current?.abort(), []);

  const start = useCallback(
    async (file: File) => {
      setFileName(file.name);
      const problem = checkFile(file, source);
      if (problem) {
        setPhase({ name: "error", key: problem });
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setShowUnmatched(false);
      setPhase({ name: "uploading" });
      try {
        const created = await uploadImport(file, source);
        setPhase({ name: "matching", job: created });
        const job = await pollImport(
          created.id,
          fetchImportJob,
          (j) => setPhase({ name: "matching", job: j }),
          { signal: controller.signal },
        );
        if (job.status === "failed") {
          setPhase({ name: "error", key: "import.error.failed" });
          return;
        }
        setPhase({ name: "done", job });
        const me = await fetchMe().catch(() => null);
        savePrompt.request({
          saved: profileIsSaved(me),
          rated: job.imported + job.already_rated,
          imported: job.imported > 0,
        });
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setPhase({
          name: "error",
          key: uploadErrorKey(e instanceof ApiError ? e.status : null),
        });
      }
    },
    [source, savePrompt],
  );

  const busy = phase.name === "uploading" || phase.name === "matching";

  function pick(files: FileList | null) {
    const file = files?.[0];
    if (file && !busy) void start(file);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-6 md:px-6">
      <h1 className="font-display text-h1 font-semibold text-ink">
        {t("import.title")}
      </h1>
      <p className="mt-2 text-ink-2">{t("import.lead")}</p>

      {phase.name !== "done" && (
        <>
          <section className="mt-6 flex flex-col gap-3">
            <h2 className="text-title font-semibold text-ink">
              {t("import.source")}
            </h2>
            <SegmentedControl
              label={t("import.source")}
              segments={IMPORT_SOURCES.map((s) => ({
                value: s,
                label: t(`import.source.${s}`),
              }))}
              value={source}
              onChange={(s) => {
                if (!busy) {
                  setSource(s);
                  setPhase({ name: "idle" });
                }
              }}
            />
            <div className="rounded-xl bg-surface-2 p-4">
              <h3 className="text-small font-semibold text-ink">
                {t("import.how.title")}
              </h3>
              <p className="mt-1 text-small text-ink-2">
                {t(`import.how.${source}`)}
              </p>
            </div>
          </section>

          <section className="mt-6">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!busy) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                pick(e.dataTransfer.files);
              }}
              className={cx(
                "flex flex-col items-center gap-3 rounded-xl border border-dashed p-6 text-center transition-colors",
                dragging
                  ? "border-accent bg-accent-soft"
                  : "border-line-strong",
              )}
            >
              <FileUp size={28} aria-hidden="true" className="text-ink-2" />
              <input
                ref={inputRef}
                type="file"
                accept={acceptFor(source)}
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => pick(e.target.files)}
              />
              <Button
                variant="primary"
                loading={busy}
                onClick={() => inputRef.current?.click()}
              >
                {t("import.pick")}
              </Button>
              <p className="text-small text-ink-2">
                {dragging ? t("import.dropActive") : t("import.drop")}
              </p>
              {fileName && (
                <p className="text-small text-ink-3 break-all">
                  {t("import.file", { name: fileName })}
                </p>
              )}
            </div>

            {busy && (
              <div role="status" aria-live="polite" className="mt-4">
                {phase.name === "uploading" ? (
                  <p className="text-small text-ink-2">
                    {t("import.uploading")}
                  </p>
                ) : (
                  <>
                    <p className="text-small text-ink-2">
                      {t("import.matching", {
                        processed: phase.job.processed,
                        total: phase.job.total,
                      })}
                    </p>
                    <div
                      role="progressbar"
                      aria-label={t("import.progress")}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progressPercent(phase.job)}
                      className="mt-2 h-1 overflow-hidden rounded-full bg-surface-3"
                    >
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-200"
                        style={{ width: `${progressPercent(phase.job)}%` }}
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {phase.name === "error" && (
              <p
                role="alert"
                className="mt-4 rounded-xl bg-danger-soft p-3 text-danger"
              >
                {t(phase.key)}
              </p>
            )}
          </section>

          <p className="mt-6 flex gap-2 text-small text-ink-2">
            <ShieldCheck size={20} aria-hidden="true" className="shrink-0" />
            <span>{t("import.privacy")}</span>
          </p>
        </>
      )}

      {phase.name === "done" && (
        <Done
          job={phase.job}
          open={showUnmatched}
          onToggle={() => setShowUnmatched((v) => !v)}
          onAgain={() => {
            setPhase({ name: "idle" });
            setFileName(null);
          }}
        />
      )}

      {savePrompt.reason && phase.name === "done" && (
        <SaveOffer
          reason={savePrompt.reason}
          rated={phase.job.imported + phase.job.already_rated}
          onSave={savePrompt.click}
          onLater={savePrompt.dismiss}
        />
      )}
    </main>
  );
}

/** The offer to save the profile, in the page flow (the fixed card would cover the result). */
function SaveOffer({
  reason,
  rated,
  onSave,
  onLater,
}: {
  reason: SavePromptReason;
  rated: number;
  onSave: () => void;
  onLater: () => void;
}) {
  const t = useT();
  const toHref = useHref();
  const text = useSavePromptText(reason, rated);
  return (
    <aside className="mt-6 rounded-2xl bg-surface-2 p-4">
      <p className="font-medium text-ink">{text}</p>
      <p className="mt-1 text-small text-ink-2">{t("savePrompt.hint")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <AppLink
          href={toHref("/profile#save")}
          onClick={onSave}
          className="press inline-flex h-9 items-center rounded-full bg-accent-strong px-4 text-small font-medium text-on-accent"
        >
          {t("savePrompt.action")}
        </AppLink>
        <Button variant="ghost" size="sm" onClick={onLater}>
          {t("savePrompt.later")}
        </Button>
      </div>
    </aside>
  );
}

function Done({
  job,
  open,
  onToggle,
  onAgain,
}: {
  job: ImportJob;
  open: boolean;
  onToggle: () => void;
  onAgain: () => void;
}) {
  const t = useT();
  const toHref = useHref();
  const s = summarize(job);
  const shown = unmatchedPreview(job.unmatched);
  return (
    <section className="mt-6 flex flex-col gap-4" aria-live="polite">
      <p className="font-display text-h2 font-semibold text-ink">
        {t("import.found", { found: s.found, total: s.total })}
      </p>
      <ul className="flex flex-col gap-1 text-ink-2">
        <li>{t("import.imported", { n: s.imported })}</li>
        {s.alreadyRated > 0 && (
          <li>{t("import.alreadyRated", { n: s.alreadyRated })}</li>
        )}
      </ul>

      {s.unmatched > 0 && (
        <div className="rounded-xl bg-surface-2 p-4">
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="flex w-full items-center justify-between gap-2 text-left text-ink"
          >
            <span>{t("import.unmatched", { n: s.unmatched })}</span>
            <span className="flex items-center gap-1 text-small text-ink-2">
              {open ? t("import.unmatchedHide") : t("import.unmatchedShow")}
              <ChevronDown
                size={20}
                aria-hidden="true"
                className={cx("transition-transform", open && "rotate-180")}
              />
            </span>
          </button>
          {open && (
            <>
              <ul className="mt-3 flex max-h-72 flex-col gap-1 overflow-y-auto text-small">
                {shown.map((item, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="min-w-0 break-words text-ink">
                      {unmatchedLabel(item)}
                    </span>
                    <span className="shrink-0 text-ink-3">
                      {t(reasonKey(item.reason))}
                    </span>
                  </li>
                ))}
              </ul>
              {s.unmatched > shown.length && (
                <p className="mt-2 text-small text-ink-3">
                  {t("import.unmatchedMore", {
                    shown: shown.length,
                    n: s.unmatched,
                  })}
                </p>
              )}
            </>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <AppLink
          href={toHref("/recommendations")}
          className="press inline-flex h-11 items-center justify-center rounded-full bg-accent-strong px-5 text-on-accent"
        >
          {t("import.toFeed")}
        </AppLink>
        <Button variant="ghost" onClick={onAgain}>
          {t("import.again")}
        </Button>
      </div>
    </section>
  );
}
