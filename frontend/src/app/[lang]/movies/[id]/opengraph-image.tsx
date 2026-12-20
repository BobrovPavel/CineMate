import { ImageResponse } from "next/og";

import { THEME_COLORS } from "@/lib/brand";
import { isLang } from "@/lib/locale";
import { parseMovieSegment } from "@/lib/movieSlug";
import { fetchPublicMovie } from "@/lib/serverApi";

export const alt = "CineMate";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
/** Generated on the server and cached: a movie card changes rarely. */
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

export default async function Image({ params }: { params: Promise<{ lang: string; id: string }> }) {
  const { lang: rawLang, id: segment } = await params;
  const lang = isLang(rawLang) ? rawLang : "en";
  const parsed = parseMovieSegment(segment);
  const result = parsed ? await fetchPublicMovie(parsed.id, lang) : null;
  const movie = result?.status === "ok" ? result.movie : null;
  const title = movie && isLatin(movie.title_en) ? movie.title_en : "CineMate";
  const outside = movie?.ratings.find((r) => r.source === "imdb") ?? movie?.ratings.at(0);
  const own = movie?.cinemate;
  const poster = await posterData(movie?.poster_path ?? null);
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
          <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1 }}>
            {movie?.year ? `${title} (${movie.year})` : title}
          </div>
          {outside && (
            <div style={{ fontSize: 44 }}>
              {outside.scale === "%" ? `${Math.round(outside.value)}%` : outside.value.toFixed(1)}
              {isLatin(outside.label) ? ` ${outside.label}` : ""}
            </div>
          )}
          {own && <div style={{ fontSize: 36 }}>{`${Math.round(own.like_percent)}% CineMate`}</div>}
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
