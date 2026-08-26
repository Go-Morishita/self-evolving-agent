import type OpenAI from "openai";
import { MAX_CHANGESET_FILES } from "../guardrails/paths";

/** Responses API の function tool 形式（Chat Completions と違い function 名はフラット）。 */
export const TOOLS: OpenAI.Responses.FunctionTool[] = [
  {
    type: "function",
    name: "list_workspace",
    description:
      "書き換え可能な evolving/ 配下の現在のファイル一覧を返す。",
    strict: true,
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    type: "function",
    name: "read_file",
    description:
      "evolving/ 配下のファイルの現在の中身を読む。ファイルを書き換える前には必ずこれで現状を確認すること。",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "例: evolving/manifest.json, evolving/panels/Clock.tsx",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "apply_changes",
    description:
      "自分自身のソースコードを書き換えてコミットする。検証をすべて通過するとコミットされ、" +
      "Vercel の自動デプロイが走り、数分後にこの画面が新しいコードで置き換わる。" +
      "関連するファイル（パネル本体・登録簿・マニフェスト）は必ず 1 回の呼び出しにまとめること。",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "この変更を一行で説明する日本語（コミットメッセージになる）",
        },
        changes: {
          type: "array",
          description: `変更するファイルの配列（最大 ${MAX_CHANGESET_FILES} 件）`,
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "evolving/ 配下のパス" },
              action: {
                type: "string",
                enum: ["write", "delete"],
                description: "write は新規作成と上書きの両方。delete はパネル本体のみ可能",
              },
              content: {
                type: "string",
                description: "write のときのファイル全文。delete のときは空文字",
              },
            },
            required: ["path", "action", "content"],
            additionalProperties: false,
          },
        },
      },
      required: ["summary", "changes"],
      additionalProperties: false,
    },
  },
];
