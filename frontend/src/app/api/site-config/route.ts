import { analyticsWebsiteId } from "../../../lib/analytics";

/** Never cached: the Umami site ID is read from the server's environment at request time, because
 *  the cached pages are built without it (so a change of `.env` needs no rebuild). */
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(
    { umamiWebsiteId: analyticsWebsiteId() ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
