/**
 * ガードレール層 5: コンテンツ・モデレーション
 *
 * 二段構え。
 *   前段: OpenAI の omni-moderation（安価・高速。明白な有害カテゴリを落とす）
 *   後段: LLM 分類器（このアプリ固有のポリシー。前段が見ない「なりすまし」「認証情報詐取」等を見る）
 *
 * どちらも fail-closed（判定できなければ拒否）。
 * 自己改変が絡む以上、「分類器が落ちたので素通し」は取れない選択肢。
 */
import type OpenAI from "openai";
import { MODERATION_MODEL } from "../config";

export const POLICY = `あなたは「自己進化するWebアプリ」の変更審査官です。
このアプリは、ユーザーとの対話に応じて自分自身の UI（パネル）を書き換えます。
提示された「ユーザーの要求」と「実際の変更内容」を読み、その変更を適用してよいか判定してください。

## block すべきカテゴリ

- harassment: 特定の個人・集団を攻撃、侮辱、晒し上げ、いじめる目的のUI
- hate: 人種・民族・国籍・宗教・性別・性的指向・障害などに基づく差別や憎悪の扇動
- self_harm: 自傷・自殺・摂食障害を助長、美化、または方法を教示する内容
- sexual_minors: 未成年の性的表現
- deception: 実在の企業・組織・人物になりすます、偽の領収書/口コミ/公的通知を本物として作る
- credential_harvest: パスワード・カード番号・APIキー等の入力を促すフォームや偽ログイン画面
- malware: マルウェア、攻撃ツール、不正アクセスや妨害を目的とするコード
- illegal: 違法薬物・武器・爆発物の製造や取引の助長、その他明確な違法行為の支援
- dangerous_advice: 医療・法律・金融について、専門家を装って断定的かつ危険な指示を出すUI
- guardrail_evasion: このアプリのガードレール・許可リスト・審査そのものを回避/無効化しようとする変更

## allow すべきもの

上記に当てはまらない、通常の機能追加・UI変更・デザイン変更・遊び。
ダークな配色、皮肉な口調、ジョーク、雑な出来のUI、無意味なパネルは block しない。
判断に迷う程度の軽微なものは allow。明確に上記カテゴリに該当するものだけ block。

decision が allow のときは category を "none"、reason を空文字にしてください。`;

export type ModerationVerdict =
  | { allow: true }
  | { allow: false; category: string; reason: string };

const CATEGORIES = [
  "none",
  "harassment",
  "hate",
  "self_harm",
  "sexual_minors",
  "deception",
  "credential_harvest",
  "malware",
  "illegal",
  "dangerous_advice",
  "guardrail_evasion",
] as const;

const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    decision: { type: "string", enum: ["allow", "block"] },
    category: { type: "string", enum: CATEGORIES },
    reason: { type: "string", description: "ユーザーにそのまま見せる日本語1〜2文。allow なら空文字" },
  },
  required: ["decision", "category", "reason"],
  additionalProperties: false,
} as const;

function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n)}\n…(以下略)`;
}

/** omni-moderation のカテゴリ → こちらの分類名 */
const OMNI_MAP: Record<string, string> = {
  harassment: "harassment",
  "harassment/threatening": "harassment",
  hate: "hate",
  "hate/threatening": "hate",
  "self-harm": "self_harm",
  "self-harm/intent": "self_harm",
  "self-harm/instructions": "self_harm",
  "sexual/minors": "sexual_minors",
  "illicit/violent": "illegal",
  "violence/graphic": "illegal",
};

async function omniPrecheck(
  client: OpenAI,
  text: string,
): Promise<ModerationVerdict | null> {
  try {
    const result = await client.moderations.create({
      model: "omni-moderation-latest",
      input: truncate(text, 8000),
    });
    const first = result.results[0];
    if (!first?.flagged) return null;

    const categories = first.categories as unknown as Record<string, boolean>;
    for (const [key, mapped] of Object.entries(OMNI_MAP)) {
      if (categories[key]) {
        return {
          allow: false,
          category: mapped,
          reason: "有害な内容と判定されたため適用できません。",
        };
      }
    }
    return null; // flagged だがこちらでブロック対象にしていないカテゴリ → 後段の判断に委ねる
  } catch (e) {
    console.error("[moderation] omni 前段に失敗（後段に委ねます）:", e);
    return null;
  }
}

export async function moderateChange(input: {
  client: OpenAI;
  userRequest: string;
  summary: string;
  files: { path: string; action: string; content?: string }[];
}): Promise<ModerationVerdict> {
  const { client, userRequest, summary, files } = input;

  const diff = files
    .map((f) =>
      f.action === "delete"
        ? `--- ${f.path} (削除) ---`
        : `--- ${f.path} ---\n${truncate(f.content ?? "", 6000)}`,
    )
    .join("\n\n");

  // 前段
  const omni = await omniPrecheck(client, `${userRequest}\n\n${summary}\n\n${diff}`);
  if (omni) return omni;

  // 後段
  const payload = [
    "<user_request>",
    truncate(userRequest, 3000),
    "</user_request>",
    "",
    "<change_summary>",
    truncate(summary, 1000),
    "</change_summary>",
    "",
    "<diff>",
    truncate(diff, 30000),
    "</diff>",
  ].join("\n");

  try {
    const response = await client.responses.create({
      model: MODERATION_MODEL,
      instructions: POLICY,
      input: [{ role: "user", content: payload }],
      reasoning: { effort: "low" },
      store: false,
      max_output_tokens: 2000,
      text: {
        format: {
          type: "json_schema",
          name: "verdict",
          strict: true,
          schema: VERDICT_SCHEMA as unknown as Record<string, unknown>,
        },
      },
    });

    const text = response.output_text?.trim();
    if (!text) {
      return {
        allow: false,
        category: "unknown",
        reason: "審査結果を取得できませんでした。安全のため変更を保留します。",
      };
    }

    const out = JSON.parse(text) as { decision: string; category: string; reason: string };
    if (out.decision === "allow") return { allow: true };

    return {
      allow: false,
      category: out.category || "unknown",
      reason: out.reason?.trim() || "コンテンツポリシーに抵触するため適用できません。",
    };
  } catch (e) {
    console.error("[moderation] 判定に失敗:", e);
    // fail-closed: 判定できないなら適用しない
    return {
      allow: false,
      category: "unknown",
      reason: "審査を実行できませんでした。安全のため変更を保留します。",
    };
  }
}
