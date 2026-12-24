import { ImageResponse } from "next/og";

import { THEME_COLORS } from "@/lib/brand";
import { isLang } from "@/lib/locale";
import { parsePersonSegment } from "@/lib/publicPerson";
import { fetchPublicPerson } from "@/lib/serverApi";

export const alt = "CineMate";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
/** Generated on the server and cached: a person page changes rarely. */
export const revalidate = 86400;

const PHOTO = "https://image.tmdb.org/t/p/w500";

/** Only Latin text: the default font of the generator has no Cyrillic. */
const isLatin = (text: string) => /^[\u0020-\u024F\u2010-\u2027]*$/.test(text);

async function photoData(path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    const response = await fetch(`${PHOTO}${path}`);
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
  const parsed = parsePersonSegment(segment);
  const result = parsed ? await fetchPublicPerson(parsed.id, lang) : null;
  const person = result?.status === "ok" ? result.person : null;
  const latin = person ? (person.second_name ?? person.name) : "";
  const name = person && isLatin(latin) ? latin : "CineMate";
  const photo = await photoData(person?.profile_path ?? null);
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
        {photo && <img src={photo} width={340} height={510} alt="" style={{ borderRadius: 16 }} />}
        <div style={{ display: "flex", flexDirection: "column", gap: 24, flex: 1 }}>
          <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.1 }}>{name}</div>
          {name !== "CineMate" && <div style={{ fontSize: 40 }}>Best movies</div>}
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
