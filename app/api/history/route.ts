import { listHistory } from "@/core/git/workspace";
import { HAS_GITHUB } from "@/core/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!HAS_GITHUB) {
    return Response.json({ available: false, entries: [] }, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    return Response.json(
      { available: true, entries: await listHistory(20) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return Response.json(
      { available: true, entries: [], error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
