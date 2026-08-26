import { EVOLVE_ENABLED, EVOLVE_PASSCODE, HAS_GITHUB } from "@/core/config";
import { getWorkspace, readEvolvingAt } from "@/core/git/workspace";
import {
  type Change,
  checkCommitBudget,
  recordCommit,
  validateChangeset,
} from "@/core/guardrails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 安全弁: evolving/ 配下を過去のコミット時点の状態に戻す。
 * エージェントからは呼べない（ツールとして公開していない）ので、人間だけが引ける。
 */
export async function POST(req: Request) {
  if (!HAS_GITHUB) {
    return Response.json({ error: "GitHub が設定されていません" }, { status: 400 });
  }
  if (!EVOLVE_ENABLED) {
    return Response.json({ error: "自己進化は停止中です" }, { status: 403 });
  }

  let body: { sha?: string; passcode?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "不正なリクエストです" }, { status: 400 });
  }

  const sha = String(body.sha ?? "");
  if (!/^[0-9a-f]{7,40}$/.test(sha)) {
    return Response.json({ error: "sha の形式が不正です" }, { status: 400 });
  }
  if (EVOLVE_PASSCODE && body.passcode !== EVOLVE_PASSCODE) {
    return Response.json({ error: "合言葉が一致しません" }, { status: 403 });
  }

  const budget = checkCommitBudget();
  if (!budget.ok) return Response.json({ error: budget.reason }, { status: 429 });

  try {
    const workspace = getWorkspace();
    const [current, target] = await Promise.all([workspace.readAll(), readEvolvingAt(sha)]);

    const changes: Change[] = [];
    for (const [path, content] of Object.entries(target)) {
      if (current[path] !== content) changes.push({ path, action: "write", content });
    }
    for (const path of Object.keys(current)) {
      if (!(path in target)) changes.push({ path, action: "delete" });
    }

    if (changes.length === 0) {
      return Response.json({ ok: true, unchanged: true });
    }

    const validation = validateChangeset(changes, current);
    if (!validation.ok) {
      return Response.json({ error: "検証に失敗しました", details: validation.errors }, { status: 400 });
    }

    const result = await workspace.commit({
      message: `revert(evolving): ${sha.slice(0, 7)} の状態に戻す\n\nvia: self-evolving-agent (rollback)`,
      changes: validation.changes,
    });
    recordCommit();

    return Response.json({ ok: true, sha: result.sha, url: result.url, files: changes.length });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
