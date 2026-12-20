import { indexNowKey } from "@/lib/seo";

export const dynamic = "force-dynamic";

/** The IndexNow key file: `/indexnow/<key>.txt` holds the key itself (INDEXNOW_KEY). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
): Promise<Response> {
  const key = indexNowKey();
  if (!key || (await params).file !== `${key}.txt`) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(key, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
