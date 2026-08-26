/**
 * Vercel デプロイ状況の取得（任意機能）。
 *
 * VERCEL_API_TOKEN が無い場合は null を返し、UI 側は
 * 「/api/version が返す SHA が変わったか」という素朴な判定にフォールバックする。
 * つまりトークン無しでも「反映されたかどうか」は分かる。
 */
import { VERCEL_API_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID } from "../config";

export type DeploymentState =
  | "QUEUED"
  | "INITIALIZING"
  | "BUILDING"
  | "READY"
  | "ERROR"
  | "CANCELED";

export type DeploymentInfo = {
  id: string;
  state: DeploymentState;
  url: string | null;
  inspectorUrl: string | null;
  createdAt: number;
  target: string | null;
};

export const HAS_VERCEL_API = Boolean(VERCEL_API_TOKEN && VERCEL_PROJECT_ID);

function teamParam(): string {
  return VERCEL_TEAM_ID ? `&teamId=${encodeURIComponent(VERCEL_TEAM_ID)}` : "";
}

async function vercel<T>(path: string): Promise<T> {
  const res = await fetch(`https://api.vercel.com${path}`, {
    cache: "no-store",
    headers: { Authorization: `Bearer ${VERCEL_API_TOKEN}` },
  });
  if (!res.ok) {
    throw new Error(`Vercel API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

type RawDeployment = {
  uid: string;
  url?: string;
  created: number;
  state?: string;
  readyState?: string;
  target?: string | null;
  inspectorUrl?: string | null;
  meta?: Record<string, string>;
};

export async function findDeploymentBySha(sha: string): Promise<DeploymentInfo | null> {
  if (!HAS_VERCEL_API) return null;

  const data = await vercel<{ deployments: RawDeployment[] }>(
    `/v6/deployments?projectId=${encodeURIComponent(VERCEL_PROJECT_ID)}&limit=20${teamParam()}`,
  );

  const hit = data.deployments.find((d) => d.meta?.githubCommitSha === sha);
  if (!hit) return null;

  return {
    id: hit.uid,
    state: ((hit.readyState ?? hit.state ?? "QUEUED") as DeploymentState),
    url: hit.url ? `https://${hit.url}` : null,
    inspectorUrl: hit.inspectorUrl ?? null,
    createdAt: hit.created,
    target: hit.target ?? null,
  };
}

/**
 * 失敗したビルドのログ末尾を取り出す。
 * これをそのまま会話に戻すと、エージェントが自分の壊した箇所を直せる。
 */
export async function getBuildErrorLog(deploymentId: string, maxLines = 60): Promise<string | null> {
  if (!HAS_VERCEL_API) return null;

  try {
    const res = await fetch(
      `https://api.vercel.com/v3/deployments/${deploymentId}/events?builds=1&direction=backward&limit=300${teamParam()}`,
      { cache: "no-store", headers: { Authorization: `Bearer ${VERCEL_API_TOKEN}` } },
    );
    if (!res.ok) return null;

    const text = await res.text();
    let events: { payload?: { text?: string }; type?: string }[] = [];
    try {
      const parsed = JSON.parse(text);
      events = Array.isArray(parsed) ? parsed : [];
    } catch {
      // NDJSON で返る場合
      events = text
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return {};
          }
        });
    }

    // ANSI カラーコードを落とす（ESC はリテラルで書けないのでエスケープから組み立てる）
    const ansi = new RegExp("\\u001b\\[[0-9;]*m", "g");
    const lines = events
      .map((e) => e.payload?.text ?? "")
      .filter((t) => typeof t === "string" && t.trim() !== "")
      .map((t) => t.replace(ansi, "").trimEnd());

    if (lines.length === 0) return null;
    return lines.slice(-maxLines).join("\n").slice(-6000);
  } catch (e) {
    console.error("[vercel] ビルドログの取得に失敗:", e);
    return null;
  }
}
