import { ImageResponse } from "next/og";

import { THEME_COLORS } from "@/lib/brand";
import { isLang } from "@/lib/locale";
import { fetchPublicRandom } from "@/lib/serverApi";

export const alt = "CineMate";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
/** Generated on the server and cached, like the cards of the movie pages. */
export const revalidate = 86400;

const POSTER = "https://image.tmdb.org/t/p/w500";

/** Only Latin text: the default font of the generator has no Cyrillic. */
const isLatin = (text: string) => /^[\u0020-\u024F\u2010-\u2027]*$/.test(text);

async function posterData(path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    const response = await fetch(`${POSTER}${path}`);
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return `data:image/jpeg;base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

export default async function Image({ params }: { params: Promise<{ lang: string }> }) {
  const { lang: raw } = await params;
  const lang = isLang(raw) ? raw : "en";
  const data = await fetchPublicRandom(lang);
  const movie = data?.movie ?? null;
  const poster = await posterData(movie?.poster_path ?? null);
  const title = movie && isLatin(movie.title) ? movie.title : null;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          gap: 56,
          padding: 64,
          background: THEME_COLORS.dark,
          color: THEME_COLORS.light,
        }}
      >
        {poster && (
          <img src={poster} width={340} height={510} alt="" style={{ borderRadius: 16 }} />
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 24, flex: 1 }}>
          <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.1 }}>
            Random movie generator
          </div>
          {title && <div style={{ fontSize: 40, opacity: 0.85 }}>{title}</div>}
          <div style={{ fontSize: 32, opacity: 0.7 }}>CineMate</div>
        </div>
      </div>
    ),
    {
      ...size,
      headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800" },
    },
  );
}
