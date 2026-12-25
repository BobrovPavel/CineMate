import { localePath } from "./langPath";
import type { Lang } from "./locale";

/** Titles the address slug is built from; `title` is the English one. An API object with `title_en`
 *  has its `title` in the page language, so the type refuses it as it is: see `slugNames`. */
export type SlugNames = { title: string; original_title?: string | null; title_en?: never };

/** The slug titles of an API object whose `title` is in the page language. */
export function slugNames(item: { title_en: string; original_title?: string | null }): SlugNames {
  return { title: item.title_en, original_title: item.original_title };
}

const MAX_SLUG_LENGTH = 60;

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/** Latin letters, digits and single dashes; Cyrillic is transliterated, anything else dropped. */
export function slugify(text: string | null | undefined): string {
  if (!text) return "";
  const latin = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[а-яё]/g, (ch) => CYRILLIC[ch] ?? "")
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return latin.slice(0, MAX_SLUG_LENGTH).replace(/-+$/, "");
}

/** The slug of a movie: from the English title, else from the original one; the same in every
 *  language version. Empty when neither gives a Latin letter or digit. */
export function movieSlug(names: SlugNames): string {
  return slugify(names.title) || slugify(names.original_title);
}

/** The last path segment of a movie page: `<id>-<slug>` (just `<id>` without a slug). */
export function movieSegment(id: number, names: SlugNames): string {
  const slug = movieSlug(names);
  return slug ? `${id}-${slug}` : String(id);
}

/** Language-free path of a movie page. */
export function moviePath(id: number, names: SlugNames): string {
  return `/movies/${movieSegment(id, names)}`;
}

/** `<id>` or `<id>-<slug>` → the id (digits only: `1e3` is not an id) and the slug as written. */
export function parseMovieSegment(segment: string): { id: number; slug: string } | null {
  const match = /^(\d{1,12})(?:-([^/]*))?$/.exec(segment);
  if (!match) return null;
  const id = Number(match[1]);
  return id >= 1 ? { id, slug: match[2] ?? "" } : null;
}

/** The address the visitor must be sent to when the written segment is not the canonical one
 *  (old `/movies/<id>`, a wrong or stale slug, leading zeros); `null` when it is right. */
export function canonicalRedirect(lang: Lang, segment: string, id: number, names: SlugNames) {
  const canonical = movieSegment(id, names);
  return segment === canonical ? null : localePath(lang, `/movies/${canonical}`);
}
