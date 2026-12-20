import { siteUrl } from "@/lib/brand";
import { collectEntries, renderSitemapIndex, splitParts } from "@/lib/sitemap";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const parts = splitParts(await collectEntries());
  return new Response(renderSitemapIndex(siteUrl().origin, parts), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
