import { DEPLOYED_SHA, EVOLVE_ENABLED, EVOLVE_PASSCODE, HAS_GITHUB } from "@/core/config";
import { HAS_VERCEL_API } from "@/core/vercel/deployments";
import { commitsInLastHour } from "@/core/guardrails/rate-limit";
import { MAX_COMMITS_PER_HOUR } from "@/core/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 今このURLで動いているデプロイの素性を返す。
 * クライアントはこの sha を監視するだけで「自分の変更が反映されたか」が分かる
 * （Vercel API トークンが無くても成立する最小の仕組み）。
 */
export async function GET() {
  return Response.json(
    {
      sha: DEPLOYED_SHA,
      shortSha: DEPLOYED_SHA ? DEPLOYED_SHA.slice(0, 7) : "local",
      env: process.env.VERCEL_ENV ?? "development",
      capabilities: {
        evolve: EVOLVE_ENABLED && (HAS_GITHUB || process.env.NODE_ENV !== "production"),
        github: HAS_GITHUB,
        vercelApi: HAS_VERCEL_API,
        passcodeRequired: Boolean(EVOLVE_PASSCODE),
      },
      budget: { usedThisHour: commitsInLastHour(), maxPerHour: MAX_COMMITS_PER_HOUR },
      now: Date.now(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
