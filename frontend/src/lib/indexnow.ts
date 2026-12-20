import { localePath } from "./langPath";
import { LANGUAGES } from "./locale";
import { moviePath, type SlugNames } from "./movieSlug";

const ENDPOINT = "https://api.indexnow.org/indexnow";

/** Both language versions of a movie page. */
export function movieIndexNowUrls(origin: string, id: number, names: SlugNames): string[] {
  return LANGUAGES.map(({ code }) => `${origin}${localePath(code, moviePath(id, names))}`);
}

/** Tells Yandex and Bing about changed addresses; `false` on any failure (never throws). The key
 *  file is served at `<origin>/indexnow/<key>.txt`. */
export async function pingIndexNow(
  urls: readonly string[],
  key: string,
  origin: string,
  send: typeof fetch = fetch,
): Promise<boolean> {
  if (urls.length === 0) return false;
  try {
    const response = await send(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: new URL(origin).host,
        key,
        keyLocation: `${origin}/indexnow/${key}.txt`,
        urlList: urls,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
