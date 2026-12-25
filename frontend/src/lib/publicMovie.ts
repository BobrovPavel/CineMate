import type { Metadata } from "next";

import { MIN_FRANCHISE_MOVIES, type Franchise } from "./franchise";
import { localePath } from "./langPath";
import type { Lang } from "./locale";
import { moviePath, slugNames } from "./movieSlug";
import { buildAlternates } from "./siteMetadata";

export type PublicRating = {
  source: string;
  label: string;
  value: number;
  scale: "10" | "%";
  votes: number | null;
  url: string | null;
};

export type PublicSimilar = {
  movie_id: number;
  title: string;
  title_ru: string | null;
  year: number | null;
  poster_path: string | null;
  percent: number;
  viewers: number;
};

/** `GET /api/public/movies/{id}?lang=`: nothing personal. */
export type PublicMovie = {
  id: number;
  public: boolean;
  lang: Lang;
  type: "movie" | "tv";
  title: string;
  second_title: string | null;
  title_en: string;
  original_title: string | null;
  year: number | null;
  genres: string[];
  runtime: number | null;
  countries: string[];
  directors: { id: number; name: string }[];
  cast: { id: number; name: string; profile_path?: string | null }[];
  poster_path: string | null;
  overview: string | null;
  /** Language of `overview` and `tagline`: the Russian page may get English text. */
  overview_lang?: "en" | "ru" | null;
  tagline: string | null;
  tagline_lang?: "en" | "ru" | null;
  ratings: PublicRating[];
  cinemate: { like_percent: number; ratings_count: number } | null;
  imdb_id: string | null;
  tmdb_url: string | null;
  wikidata_id: string | null;
  updated_at: string | null;
  similar_liked_by: number;
  similar: PublicSimilar[];
  similar_page?: boolean;
  /** Age rating of the page country (RU for `ru`, else US). */
  certification?: string | null;
  franchise?: Franchise | null;
  /** Up to 8 keywords with an open page (English version only). */
  keywords?: { id: number; name: string }[];
};

/** `lang` attribute for a text in `textLang` on a page in `pageLang`: only a foreign one gets it. */
export function textLangAttr(
  textLang: "en" | "ru" | null | undefined,
  pageLang: string,
): "en" | "ru" | undefined {
  return textLang && textLang !== pageLang ? textLang : undefined;
}

/** Our own rating enters the markup only with this many ratings in the pool. */
export const MIN_RATINGS_FOR_MARKUP = 10;
const POSTER_BASE = "https://image.tmdb.org/t/p/w500";
const DESCRIPTION_FALLBACK_LENGTH = 155;

/** `Interstellar (2014) — rating and similar movies`; the layout adds ` | CineMate`. */
export function movieTitleTag(movie: PublicMovie, lang: Lang, watch = false): string {
  const name = movie.year ? `${movie.title} (${movie.year})` : movie.title;
  if (lang === "ru") return `${name} — рейтинг и похожие фильмы`;
  // With US services the page answers «where to watch …» too (English only).
  return watch
    ? `${name} — where to watch, rating and similar movies`
    : `${name} — rating and similar movies`;
}

function similarCount(n: number, lang: Lang): string {
  if (lang !== "ru") return `${n} similar ${n === 1 ? "movie" : "movies"}`;
  const last = n % 10;
  const tens = n % 100;
  const word =
    last === 1 && tens !== 11
      ? "похожий фильм"
      : last >= 2 && last <= 4 && (tens < 12 || tens > 14)
        ? "похожих фильма"
        : "похожих фильмов";
  return `${n} ${word}`;
}

function number(value: number, lang: Lang): string {
  const text = value.toFixed(1);
  return lang === "ru" ? text.replace(".", ",") : text;
}

function percent(value: number, lang: Lang): string {
  const text = String(Math.round(value));
  return lang === "ru" ? `${text} %` : `${text}%`;
}

/** `8,7 на IMDb · понравился 91 % зрителей CineMate · 20 похожих фильмов`: the numbers that exist.
 *  A movie without any of them gets the start of its overview. */
export function movieDescription(movie: PublicMovie, lang: Lang, watch = false): string {
  const base = movieDescriptionBase(movie, lang);
  if (!watch || lang !== "en") return base;
  return base ? `Where to watch · ${base}` : "Where to watch";
}

function movieDescriptionBase(movie: PublicMovie, lang: Lang): string {
  const outside =
    movie.ratings.find((r) => r.source === "imdb") ?? movie.ratings.find((r) => r.source === "tmdb");
  const parts: string[] = [];
  if (outside) {
    parts.push(
      lang === "ru"
        ? `${number(outside.value, lang)} на ${outside.label}`
        : `${number(outside.value, lang)} on ${outside.label}`,
    );
  }
  if (movie.cinemate) {
    const share = percent(movie.cinemate.like_percent, lang);
    parts.push(
      lang === "ru"
        ? `понравился ${share} зрителей CineMate`
        : `liked by ${share} of CineMate viewers`,
    );
  }
  if (movie.similar.length > 0) parts.push(similarCount(movie.similar.length, lang));
  if (parts.length > 0) return parts.join(" · ");
  const overview = (movie.overview ?? "").replace(/\s+/g, " ").trim();
  return overview.length > DESCRIPTION_FALLBACK_LENGTH
    ? `${overview.slice(0, DESCRIPTION_FALLBACK_LENGTH - 1).trimEnd()}…`
    : overview;
}

/** Head of a movie page (`watch`: the English page has US services): title, description, canonical and `hreflang`, `noindex` outside the
 *  public set. The social image comes from the route's `opengraph-image`. */
export function movieMetadata(movie: PublicMovie, lang: Lang, watch = false): Metadata {
  const path = moviePath(movie.id, slugNames(movie));
  const title = movieTitleTag(movie, lang, watch);
  const description = movieDescription(movie, lang, watch);
  return {
    title,
    description,
    alternates: buildAlternates(lang, path),
    robots: movie.public ? undefined : { index: false, follow: true },
    openGraph: {
      type: movie.type === "tv" ? "video.tv_show" : "video.movie",
      title,
      description,
      url: localePath(lang, path),
      locale: lang === "ru" ? "ru_RU" : "en_US",
    },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** ISO 8601 duration of a runtime in minutes. */
export function isoDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `PT${hours > 0 ? `${hours}H` : ""}${rest > 0 || hours === 0 ? `${rest}M` : ""}`;
}

/**
 * `Movie` structured data. `aggregateRating` is only our own rating (share of likes, 100 at best)
 * and only with enough ratings; IMDb, TMDB and Kinopoisk values are other people's and stay out.
 */
export function movieJsonLd(movie: PublicMovie, lang: Lang, origin: string): Record<string, unknown> {
  const sameAs = [
    movie.imdb_id ? `https://www.imdb.com/title/${movie.imdb_id}/` : null,
    movie.tmdb_url,
    movie.wikidata_id ? `https://www.wikidata.org/wiki/${movie.wikidata_id}` : null,
  ].filter((url): url is string => url !== null);
  const own = movie.cinemate;
  return {
    "@context": "https://schema.org",
    "@type": movie.type === "tv" ? "TVSeries" : "Movie",
    name: movie.title,
    ...(movie.second_title ? { alternateName: movie.second_title } : {}),
    url: `${origin}${localePath(lang, moviePath(movie.id, slugNames(movie)))}`,
    ...(movie.poster_path ? { image: `${POSTER_BASE}${movie.poster_path}` } : {}),
    ...(movie.year ? { datePublished: String(movie.year) } : {}),
    ...(movie.directors.length > 0
      ? { director: movie.directors.map((p) => ({ "@type": "Person", name: p.name })) }
      : {}),
    ...(movie.cast.length > 0
      ? { actor: movie.cast.map((p) => ({ "@type": "Person", name: p.name })) }
      : {}),
    ...(movie.genres.length > 0 ? { genre: movie.genres } : {}),
    ...(movie.overview ? { description: movie.overview } : {}),
    ...(movie.runtime && movie.type === "movie" ? { duration: isoDuration(movie.runtime) } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
    ...(movie.certification ? { contentRating: movie.certification } : {}),
    ...(movie.franchise && movie.franchise.movies.length >= MIN_FRANCHISE_MOVIES
      ? { isPartOf: { "@type": "MovieSeries", name: movie.franchise.name } }
      : {}),
    ...(own && own.ratings_count >= MIN_RATINGS_FOR_MARKUP
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: own.like_percent,
            bestRating: 100,
            worstRating: 0,
            ratingCount: own.ratings_count,
          },
        }
      : {}),
  };
}

/** JSON for a `<script type="application/ld+json">`: `<` is escaped so the data cannot close it. */
export function jsonLdScript(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
