import { HAS_VERCEL_API, findDeploymentBySha, getBuildErrorLog } from "@/core/vercel/deployments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const sha = new URL(req.url).searchParams.get("sha");
  if (!sha) return Response.json({ error: "sha が必要です" }, { status: 400 });
  if (!HAS_VERCEL_API) return Response.json({ available: false }, { headers: noStore });

  try {
    const deployment = await findDeploymentBySha(sha);
    if (!deployment) return Response.json({ available: true, deployment: null }, { headers: noStore });

    const log = deployment.state === "ERROR" ? await getBuildErrorLog(deployment.id) : null;
    return Response.json({ available: true, deployment, errorLog: log }, { headers: noStore });
  } catch (e) {
    return Response.json(
      { available: true, error: e instanceof Error ? e.message : String(e) },
      { status: 502, headers: noStore },
    );
  }
}

const noStore = { "Cache-Control": "no-store" };
