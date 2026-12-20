import { siteUrl } from "@/lib/brand";
import { collectEntries, renderSitemapPart, splitParts } from "@/lib/sitemap";

export const dynamic = "force-dynamic";

/** `/sitemaps/1.xml`, `/sitemaps/2.xml`, ...: the parts listed in `/sitemap.xml`. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
): Promise<Response> {
  const match = /^([1-9]\d*)\.xml$/.exec((await params).file);
  const part = match ? splitParts(await collectEntries())[Number(match[1]) - 1] : undefined;
  if (!part) return new Response("Not found", { status: 404 });
  return new Response(renderSitemapPart(siteUrl().origin, part), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
