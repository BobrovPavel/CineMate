import { siteUrl } from "@/lib/brand";
import { buildRobotsTxt } from "@/lib/seo";

// A route handler rather than `robots.ts`: the metadata type has no `Clean-param` (Yandex).
export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response(buildRobotsTxt(siteUrl().origin), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
