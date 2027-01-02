import { DEFAULT_LANG, localePath } from "./langPath";
import { LANGUAGES, type Lang } from "./locale";
import { moviePath } from "./movieSlug";
import { catalogSitemapPaths } from "./catalog";
import { similarPath } from "./similarPage";
import { keywordPath } from "./keywords";
import { personPath } from "./publicPerson";
import { randomPagePaths } from "./randomPages";
import {
  fetchSitemapFacets,
  fetchSitemapKeywords,
  fetchSitemapMovies,
  fetchSitemapPeople,
  fetchSitemapRandomPages,
  fetchSitemapSimilar,
} from "./serverFetch";

/** The protocol allows 50 000 addresses in one file. */
export const MAX_URLS_PER_SITEMAP = 50_000;
/** Every entry is one page, written once per language version. */
export const ENTRIES_PER_PART = Math.floor(MAX_URLS_PER_SITEMAP / LANGUAGES.length);

/** A page by its language-free path (`/`, `/movies/5`); the versions are added here. */
export type SitemapEntry = {
  path: string;
  lastmod?: Date;
  /** The language versions that exist (all when omitted): a keyword page is English only. */
  langs?: readonly Lang[];
};
export type SitemapSource = () => Promise<SitemapEntry[]> | SitemapEntry[];

const STARTED_AT = new Date();

/** The home page changes with a release: the start of this server process is the best date. */
const homeSource: SitemapSource = () => [
  { path: "/", lastmod: STARTED_AT },
  { path: "/random", lastmod: STARTED_AT },
  { path: "/privacy", lastmod: STARTED_AT },
];

/** `/random/series` and `/random/<genre>`: only those the API says exist (a genre needs enough
 *  films), so a page that answers 404 is never listed. */
const randomSource: SitemapSource = async () => {
  const pages = await fetchSitemapRandomPages();
  return pages ? randomPagePaths(pages).map((path) => ({ path, lastmod: STARTED_AT })) : [];
};

/** The public set of movies (one rule for the sitemap and the pages, see the API). */
const movieSource: SitemapSource = async () =>
  (await fetchSitemapMovies()).map((m) => ({
    path: moviePath(m.id, m),
    ...(m.lastmod ? { lastmod: new Date(m.lastmod) } : {}),
  }));

/** The «Movies like X» pages: only movies with enough data (the same rule as the page's 404). */
const similarSource: SitemapSource = async () =>
  (await fetchSitemapSimilar()).map((m) => ({
    path: similarPath(m.id, m),
    ...(m.lastmod ? { lastmod: new Date(m.lastmod) } : {}),
  }));

/** People with an open page: the API lists only those the page itself marks as indexable. */
const peopleSource: SitemapSource = async () =>
  (await fetchSitemapPeople()).map((p) => ({ path: personPath(p.id, p.name) }));

/** Keyword pages with enough movies: the English version only (keywords have no translation). */
const keywordSource: SitemapSource = async () =>
  (await fetchSitemapKeywords()).map((k) => ({
    path: keywordPath(k.id, k.name),
    langs: ["en"] as const,
  }));

/** The indexable catalogue pages of films and of series (the same rule as the pages' own
 *  `index`, see `catalog.ts`); the two sections are counted apart. */
const catalogSource: SitemapSource = async () => {
  const sections = await Promise.all((["movie", "tv"] as const).map(fetchSitemapFacets));
  return sections.flatMap((facets) =>
    facets ? catalogSitemapPaths(facets).map((path) => ({ path })) : [],
  );
};

/**
 * Where the addresses come from. Movie and catalogue pages add their own source:
 * `sitemapSources.push(async () => [...])` (a function returning `{ path, lastmod }` entries).
 */
export const sitemapSources: SitemapSource[] = [
  homeSource,
  randomSource,
  movieSource,
  similarSource,
  catalogSource,
  peopleSource,
  keywordSource,
];

export async function collectEntries(
  sources: readonly SitemapSource[] = sitemapSources,
): Promise<SitemapEntry[]> {
  const seen = new Set<string>();
  const entries: SitemapEntry[] = [];
  for (const source of sources) {
    for (const entry of await source()) {
      if (seen.has(entry.path)) continue;
      seen.add(entry.path);
      entries.push(entry);
    }
  }
  return entries;
}

export function splitParts<T>(items: readonly T[], size = ENTRIES_PER_PART): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
  return parts.length > 0 ? parts : [[]];
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function latest(entries: readonly SitemapEntry[]): Date | undefined {
  const times = entries.flatMap((e) => (e.lastmod ? [e.lastmod.getTime()] : []));
  return times.length > 0 ? new Date(Math.max(...times)) : undefined;
}

const lastmodTag = (date: Date | undefined) =>
  date ? `<lastmod>${date.toISOString()}</lastmod>` : "";

/** `/sitemap.xml`: the list of parts, each with the date of its newest page. */
export function renderSitemapIndex(origin: string, parts: readonly SitemapEntry[][]): string {
  const items = parts
    .map(
      (part, i) =>
        `<sitemap><loc>${escapeXml(`${origin}/sitemaps/${i + 1}.xml`)}</loc>${lastmodTag(latest(part))}</sitemap>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${items}</sitemapindex>\n`;
}

/** One part: a `<url>` per page and language, each naming all versions (`hreflang`). */
export function renderSitemapPart(origin: string, entries: readonly SitemapEntry[]): string {
  const abs = (code: (typeof LANGUAGES)[number]["code"], path: string) =>
    escapeXml(`${origin}${localePath(code, path)}`);
  const urls = entries.flatMap((entry) => {
    const versions = LANGUAGES.filter(({ code }) => !entry.langs || entry.langs.includes(code));
    const fallback = versions.some(({ code }) => code === DEFAULT_LANG)
      ? DEFAULT_LANG
      : versions[0]?.code;
    return versions.map(({ code }) => {
      const links = [
        ...versions.map(
          ({ code: other }) =>
            `<xhtml:link rel="alternate" hreflang="${other}" href="${abs(other, entry.path)}"/>`,
        ),
        ...(fallback
          ? [`<xhtml:link rel="alternate" hreflang="x-default" href="${abs(fallback, entry.path)}"/>`]
          : []),
      ].join("");
      return `<url><loc>${abs(code, entry.path)}</loc>${lastmodTag(entry.lastmod)}${links}</url>`;
    });
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls}</urlset>\n`;
}
