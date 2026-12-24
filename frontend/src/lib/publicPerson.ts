import type { Metadata } from "next";

import { breadcrumbJsonLd } from "./catalog";
import { translate } from "./i18n";
import { localePath } from "./langPath";
import type { Lang } from "./locale";
import { movieSegment, parseMovieSegment, slugify } from "./movieSlug";
import { buildAlternates } from "./siteMetadata";

export type PublicPersonMovie = {
  id: number;
  type: "movie" | "tv";
  title: string;
  title_en: string;
  original_title: string | null;
  year: number | null;
  poster_path: string | null;
  role: string | null;
  cinemate: { like_percent: number; ratings_count: number } | null;
};

/** `GET /api/public/people/{id}?lang=`: nothing personal. `public` says whether search engines
 *  may index the page. */
export type PublicPerson = {
  id: number;
  public: boolean;
  lang: Lang;
  name: string;
  second_name: string | null;
  profile_path: string | null;
  actor: PublicPersonMovie[];
  director: PublicPersonMovie[];
};

/** Films per page of a list; a longer list continues on `?page=N`. */
export const PEOPLE_PAGE_SIZE = 60;
const PHOTO_BASE = "https://image.tmdb.org/t/p/w500";
const DESCRIPTION_TOP = 3;

/** The English name: the address slug is the same in every language version. */
export function englishName(person: Pick<PublicPerson, "name" | "second_name">): string {
  return person.second_name ?? person.name;
}

/** `<id>-<slug>`, just `<id>` when the name gives no Latin letter. */
export function personSegment(id: number, name: string): string {
  return movieSegment(id, { title: slugify(name) });
}

/** Language-free path of a person page. */
export function personPath(id: number, name: string): string {
  return `/people/${personSegment(id, name)}`;
}

/** Same address rules as movies: digits only, `1e3` is not an id. */
export const parsePersonSegment = parseMovieSegment;

/** Where a request with this segment must go (the written one is not the canonical one); `null`
 *  when it is right. */
export function personCanonicalRedirect(
  lang: Lang,
  segment: string,
  id: number,
  name: string,
): string | null {
  const canonical = personSegment(id, name);
  return segment === canonical ? null : localePath(lang, `/people/${canonical}`);
}

/** Pages of the longest list (at least one). */
export function personPageCount(person: PublicPerson): number {
  return Math.max(
    1,
    Math.ceil(person.actor.length / PEOPLE_PAGE_SIZE),
    Math.ceil(person.director.length / PEOPLE_PAGE_SIZE),
  );
}

/** `?page=` as a page number: `null` when it is not a whole number from 1 (`undefined` is page 1). */
export function parsePageParam(value: string | string[] | undefined): number | null {
  if (value === undefined) return 1;
  if (typeof value !== "string" || !/^[1-9]\d{0,5}$/.test(value)) return null;
  return Number(value);
}

export function pageSlice<T>(items: T[], page: number): T[] {
  return items.slice((page - 1) * PEOPLE_PAGE_SIZE, page * PEOPLE_PAGE_SIZE);
}

/** Language-free path of one page of the lists (`?page=` only from the second). */
export function personPagePath(person: PublicPerson, page: number): string {
  const path = personPath(person.id, englishName(person));
  return page > 1 ? `${path}?page=${page}` : path;
}

/** `Tom Hanks movies: the best films to watch` / `Том Хэнкс: лучшие фильмы — что посмотреть`
 *  (the name is never declined); the layout adds ` | CineMate`. */
export function personTitleTag(person: PublicPerson, lang: Lang, page = 1): string {
  const t = translate(lang);
  const base = t("people.title", { name: person.name });
  return page > 1
    ? `${base} (${t("catalog.pageOf", { page, pages: personPageCount(person) })})`
    : base;
}

function percentText(value: number, lang: Lang): string {
  const text = String(Math.round(value));
  return lang === "ru" ? `${text} %` : `${text}%`;
}

/** The three most liked films with their share of likes, else a plain line about the page. */
export function personDescription(person: PublicPerson, lang: Lang): string {
  const t = translate(lang);
  const liked = [...person.actor, ...person.director]
    .filter((m) => m.cinemate)
    .filter((m, i, all) => all.findIndex((o) => o.id === m.id) === i)
    .sort((a, b) => (b.cinemate?.like_percent ?? 0) - (a.cinemate?.like_percent ?? 0))
    .slice(0, DESCRIPTION_TOP);
  if (liked.length === 0) return t("people.descriptionPlain", { name: person.name });
  const top = liked
    .map((m) => `${m.title} (${percentText(m.cinemate?.like_percent ?? 0, lang)})`)
    .join(", ");
  return t("people.description", { name: person.name, top });
}

/** Head of a person page: title, description, canonical and `hreflang`, `noindex` outside the
 *  open set. The social image comes from the route's `opengraph-image`. */
export function personMetadata(person: PublicPerson, lang: Lang, page = 1): Metadata {
  const path = personPagePath(person, page);
  const title = personTitleTag(person, lang, page);
  const description = personDescription(person, lang);
  return {
    title,
    description,
    alternates: buildAlternates(lang, path),
    robots: person.public ? undefined : { index: false, follow: true },
    openGraph: {
      type: "profile",
      title,
      description,
      url: localePath(lang, path),
      locale: lang === "ru" ? "ru_RU" : "en_US",
    },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** `Person` structured data: only what the page shows (name, second name, photo). */
export function personJsonLd(person: PublicPerson, lang: Lang, origin: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name: person.name,
    ...(person.second_name ? { alternateName: person.second_name } : {}),
    url: `${origin}${localePath(lang, personPath(person.id, englishName(person)))}`,
    ...(person.profile_path ? { image: `${PHOTO_BASE}${person.profile_path}` } : {}),
  };
}

export function personBreadcrumbs(person: PublicPerson) {
  return [
    { name: "CineMate", path: "/" },
    { name: person.name, path: personPath(person.id, englishName(person)) },
  ];
}

export function personBreadcrumbJsonLd(person: PublicPerson, lang: Lang, origin: string) {
  return breadcrumbJsonLd(personBreadcrumbs(person), lang, origin);
}
