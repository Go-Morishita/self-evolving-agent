/**
 * ハーネス設定（不変領域）。
 * ここを含む `evolving/` 以外の全ファイルは、エージェントから物理的に書き換え不能。
 */

export const AGENT_MODEL = process.env.AGENT_MODEL ?? "gpt-5.5";
export const MODERATION_MODEL = process.env.MODERATION_MODEL ?? "gpt-5.4-mini";
/** 会話・コード生成の思考量。low | medium | high */
export const AGENT_EFFORT = (process.env.AGENT_EFFORT ?? "medium") as "low" | "medium" | "high";

export const GITHUB_REPO = process.env.GITHUB_REPO ?? "";
export const GITHUB_BRANCH = process.env.GITHUB_BRANCH ?? "main";
export const GITHUB_TOKEN = process.env.GITHUB_TOKEN ?? "";

export const VERCEL_API_TOKEN = process.env.VERCEL_API_TOKEN ?? "";
export const VERCEL_PROJECT_ID = process.env.VERCEL_PROJECT_ID ?? "";
export const VERCEL_TEAM_ID = process.env.VERCEL_TEAM_ID ?? "";

/** 自己進化のキルスイッチ。false で会話のみ可能になる。 */
export const EVOLVE_ENABLED = process.env.EVOLVE_ENABLED !== "false";

/** 設定されていればコミット実行に合言葉が必要（公開URLの荒らし対策）。 */
export const EVOLVE_PASSCODE = process.env.EVOLVE_PASSCODE ?? "";

export const MAX_COMMITS_PER_HOUR = Number(process.env.MAX_COMMITS_PER_HOUR ?? 12);

/** エージェントの1ターンあたりのツール呼び出し上限（暴走防止）。 */
export const MAX_TOOL_ITERATIONS = 12;

/** コミット著者。Vercel のデプロイに通る必要があるため固定。 */
export const COMMIT_AUTHOR = {
  name: "self-evolving-agent",
  email: "go.morishita.dev@gmail.com",
};

export const IS_PRODUCTION = process.env.NODE_ENV === "production";

/** GitHub 経由でコミットできる構成かどうか。 */
export const HAS_GITHUB = Boolean(GITHUB_REPO && GITHUB_TOKEN);

/** 現在デプロイされているコミット SHA（Vercel が注入。ローカルでは undefined）。 */
export const DEPLOYED_SHA = process.env.VERCEL_GIT_COMMIT_SHA ?? null;
