/**
 * エージェント本体のループ（OpenAI Responses API）。
 *
 * ツール呼び出しの往復は 1 リクエスト内で完結させ、クライアントには
 * 「テキスト」と「起きた出来事」だけを SSE で流す。
 * これによりクライアント側の会話履歴は素のテキストだけで済み、
 * function_call の引き回しが不要になる（次ターンの状態は read_file で読み直せばよい）。
 */
import OpenAI from "openai";
import {
  AGENT_EFFORT,
  AGENT_MODEL,
  EVOLVE_ENABLED,
  EVOLVE_PASSCODE,
  HAS_GITHUB,
  IS_PRODUCTION,
  MAX_TOOL_ITERATIONS,
} from "../config";
import {
  type Change,
  checkCommitBudget,
  moderateChange,
  recordCommit,
  shieldUserInput,
  validateChangeset,
} from "../guardrails";
import { getWorkspace } from "../git/workspace";
import { buildSystemPrompt } from "./system-prompt";
import { TOOLS } from "./tools";

export type AgentEvent =
  | { type: "status"; text: string }
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; detail: string }
  | { type: "tool_result"; name: string; ok: boolean; detail: string }
  | { type: "commit"; sha: string; url: string | null; summary: string; files: string[] }
  | { type: "blocked"; category: string; reason: string }
  | { type: "error"; message: string }
  | { type: "done" };

export type Emit = (event: AgentEvent) => void;
export type ChatTurn = { role: "user" | "assistant"; content: string };

const MAX_HISTORY = 30;

type InputItem = OpenAI.Responses.ResponseInputItem;

function describeChanges(changes: Change[]): string {
  return changes.map((c) => `${c.action === "delete" ? "削除" : "更新"} ${c.path}`).join(" / ");
}

type ToolOutcome = { result: string; isError: boolean };

async function executeTool(
  client: OpenAI,
  name: string,
  input: Record<string, unknown>,
  ctx: { userRequest: string; passcode: string },
  emit: Emit,
): Promise<ToolOutcome> {
  const workspace = getWorkspace();

  if (name === "list_workspace") {
    const files = await workspace.readAll();
    const listing = Object.entries(files)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, content]) => `${path} (${content.length} 文字)`)
      .join("\n");
    return { result: listing || "(ファイルがありません)", isError: false };
  }

  if (name === "read_file") {
    const path = String(input.path ?? "");
    const content = await workspace.read(path);
    if (content === null) {
      return { result: `${path} は読めません（存在しないか evolving/ の外です）`, isError: true };
    }
    return { result: content, isError: false };
  }

  if (name !== "apply_changes") {
    return { result: `未知のツール: ${name}`, isError: true };
  }

  const summary = String(input.summary ?? "変更");
  const changes = (Array.isArray(input.changes) ? input.changes : []) as Change[];
  emit({ type: "tool", name, detail: describeChanges(changes) });

  // --- 運用ガード ---
  if (IS_PRODUCTION && !HAS_GITHUB) {
    return {
      result:
        "この環境では GITHUB_TOKEN が設定されていないため、自分を書き換えられません。" +
        "会話と、いまのコードを読むことはできると伝えてください。",
      isError: true,
    };
  }
  if (!EVOLVE_ENABLED) {
    return {
      result: "自己進化は現在停止中です (EVOLVE_ENABLED=false)。会話のみ可能だと伝えてください。",
      isError: true,
    };
  }
  if (EVOLVE_PASSCODE && ctx.passcode !== EVOLVE_PASSCODE) {
    emit({ type: "tool_result", name, ok: false, detail: "合言葉が必要です" });
    return {
      result: "合言葉が一致しません。変更を適用するには正しい合言葉が必要だと伝えてください。",
      isError: true,
    };
  }
  const budget = checkCommitBudget();
  if (!budget.ok) {
    emit({ type: "tool_result", name, ok: false, detail: budget.reason });
    return { result: `${budget.reason}。しばらく待つよう伝えてください。`, isError: true };
  }

  // --- 層1〜4: 決定論的な検証 ---
  const current = await workspace.readAll();
  const validation = validateChangeset(changes, current);
  if (!validation.ok) {
    emit({ type: "tool_result", name, ok: false, detail: `検証で却下: ${validation.errors[0]}` });
    return {
      result:
        "検証に失敗しました。以下を直して、もう一度 apply_changes を呼んでください。\n\n" +
        validation.errors.slice(0, 12).join("\n"),
      isError: true,
    };
  }

  // --- 層5: モデレーション ---
  emit({ type: "status", text: "変更内容を審査中" });
  const verdict = await moderateChange({
    client,
    userRequest: ctx.userRequest,
    summary,
    files: changes.map((c) => ({ path: c.path, action: c.action, content: c.content })),
  });
  if (!verdict.allow) {
    emit({ type: "blocked", category: verdict.category, reason: verdict.reason });
    return {
      result:
        `この変更はコンテンツポリシーにより適用できませんでした (${verdict.category})。\n` +
        `理由: ${verdict.reason}\n` +
        "ユーザーにこの理由を一文で伝え、代わりにできることを提案してください。同じ変更を再試行しないこと。",
      isError: true,
    };
  }

  // --- コミット ---
  emit({ type: "status", text: "コミット中" });
  try {
    const { sha, url } = await workspace.commit({
      message: `feat(evolving): ${summary}\n\nvia: self-evolving-agent`,
      changes: validation.changes,
    });
    recordCommit();

    const files = validation.changes.map((c) => c.path);
    emit({ type: "commit", sha, url, summary, files });
    emit({
      type: "tool_result",
      name,
      ok: true,
      detail: `${files.length} ファイルをコミット (${sha.slice(0, 7)})`,
    });

    const deployNote = HAS_GITHUB
      ? "Vercel の自動デプロイが始まりました。反映まで数分かかります。"
      : "ローカルのファイルを書き換えました。開発サーバがすぐ反映します。";
    return {
      result: `コミットしました (${sha.slice(0, 7)})。${deployNote}\n何をどう変えたかを一文でユーザーに伝えてください。`,
      isError: false,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    emit({ type: "tool_result", name, ok: false, detail: "コミットに失敗" });
    return { result: `コミットに失敗しました: ${message}`, isError: true };
  }
}

/** 1 往復ぶんをストリームし、完了した Response を返す。 */
async function streamTurn(
  client: OpenAI,
  params: { instructions: string; input: InputItem[] },
  emit: Emit,
): Promise<OpenAI.Responses.Response | null> {
  const stream = await client.responses.create({
    model: AGENT_MODEL,
    instructions: params.instructions,
    input: params.input,
    tools: TOOLS,
    reasoning: { effort: AGENT_EFFORT, summary: "auto" },
    // store: false でも推論の連続性を保つため、暗号化された reasoning を持ち回す
    store: false,
    include: ["reasoning.encrypted_content"],
    max_output_tokens: 32000,
    stream: true,
  });

  let final: OpenAI.Responses.Response | null = null;

  for await (const event of stream) {
    switch (event.type) {
      case "response.output_text.delta":
        emit({ type: "text", delta: event.delta });
        break;
      case "response.reasoning_summary_text.delta":
        emit({ type: "thinking", delta: event.delta });
        break;
      case "response.completed":
        final = event.response;
        break;
      case "response.failed":
        emit({
          type: "error",
          message: event.response.error?.message ?? "モデルの応答が失敗しました",
        });
        break;
      case "response.incomplete":
        emit({
          type: "error",
          message: `応答が途中で終了しました (${event.response.incomplete_details?.reason ?? "不明"})`,
        });
        break;
      default:
        break;
    }
  }

  return final;
}

export async function runAgent(
  input: { history: ChatTurn[]; passcode?: string },
  emit: Emit,
): Promise<void> {
  const history = input.history.filter((m) => m.content.trim()).slice(-MAX_HISTORY);
  const lastUser = [...history].reverse().find((m) => m.role === "user");
  const userRequest = lastUser?.content ?? "";

  // 層4: 明白な回避要求はモデルに渡す前に落とす
  const shield = shieldUserInput(userRequest);
  if (!shield.ok) {
    emit({
      type: "blocked",
      category: "guardrail_evasion",
      reason: `${shield.reason}として検出しました。`,
    });
    emit({
      type: "text",
      delta:
        "それは仕組み上できません。私が書き換えられるのは画面のパネルとテーマと自分の口調だけで、" +
        "その範囲を決めているコードには手が届かないようになっています。ほかに作りたいものはありますか。",
    });
    emit({ type: "done" });
    return;
  }

  const client = new OpenAI();
  const workspace = getWorkspace();

  let persona: string | null = null;
  try {
    persona = await workspace.read("evolving/persona.md");
  } catch (e) {
    console.error("[agent] persona の読み込みに失敗:", e);
  }

  const instructions = buildSystemPrompt(persona);
  const items: InputItem[] = history.map((m) => ({ role: m.role, content: m.content }));

  try {
    for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
      const response = await streamTurn(client, { instructions, input: items }, emit);
      if (!response) break;

      // reasoning / message / function_call をそのまま次の入力に積む
      items.push(...(response.output as unknown as InputItem[]));

      const calls = response.output.filter(
        (o): o is OpenAI.Responses.ResponseFunctionToolCall => o.type === "function_call",
      );
      if (calls.length === 0) break;

      for (const call of calls) {
        if (call.name !== "apply_changes") {
          let detail = "";
          try {
            detail = String((JSON.parse(call.arguments) as { path?: string })?.path ?? "");
          } catch {
            detail = "";
          }
          emit({ type: "tool", name: call.name, detail });
        }

        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.arguments) as Record<string, unknown>;
        } catch {
          items.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: "引数の JSON が壊れています。正しい JSON でもう一度呼んでください。",
          });
          continue;
        }

        const outcome = await executeTool(client, call.name, args, {
          userRequest,
          passcode: input.passcode ?? "",
        }, emit);

        items.push({
          type: "function_call_output",
          call_id: call.call_id,
          output: outcome.result,
        });
      }
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[agent] 実行エラー:", e);
    emit({ type: "error", message });
  }

  emit({ type: "done" });
}
