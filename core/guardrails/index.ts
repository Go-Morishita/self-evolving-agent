/**
 * ガードレールの統合レイヤ。
 *
 * 変更セットは以下を「全部」通らないと 1 バイトもコミットされない。
 *
 *   層1 パス許可リスト     (paths.ts)          — 決定論的。ハーネス自身は書き換え不能
 *   層2 生成コード静的解析  (static-analysis.ts) — 外部通信 / DOM 注入 / 動的実行の遮断
 *   層3 スキーマ検証        (schema.ts)          — theme / manifest の値域
 *   層4 プロンプトシールド  (prompt-shield.ts)   — persona 経由のプロンプト注入
 *   層5 モデレーション      (moderation.ts)      — 有害用途への転用（呼び出し側で実行）
 *   層6 レート制限          (rate-limit.ts)      — 暴走の抑制（呼び出し側で実行）
 *
 * このファイルは層1〜4の同期チェックをまとめる。
 */
import {
  MAX_CHANGESET_BYTES,
  MAX_CHANGESET_FILES,
  MAX_FILE_BYTES,
  checkDeletable,
  checkPath,
} from "./paths";
import { analyzePanel, analyzeRegistry } from "./static-analysis";
import { ManifestSchema, validateStructuredFile } from "./schema";
import { shieldPersona } from "./prompt-shield";

export * from "./paths";
export * from "./schema";
export * from "./prompt-shield";
export * from "./rate-limit";
export * from "./moderation";

export type Change = { path: string; action: "write" | "delete"; content?: string };

export type ValidationResult =
  | { ok: true; changes: Change[] }
  | { ok: false; errors: string[] };

const REGISTRY_PATH = "evolving/panels/index.ts";
const MANIFEST_PATH = "evolving/manifest.json";

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** panels/index.ts から `import X from "./X"` と `key: X` の対応を抽出する。 */
function parseRegistry(source: string): { imports: Set<string>; entries: Map<string, string> } {
  const imports = new Set<string>();
  const entries = new Map<string, string>();

  for (const line of source.split("\n")) {
    const imp = /^\s*import\s+([A-Z][A-Za-z0-9]*)\s+from\s+["']\.\/([A-Z][A-Za-z0-9]*)["']/.exec(line);
    if (imp && imp[1] === imp[2]) {
      imports.add(imp[1]);
      continue;
    }
    const ent = /^\s*["']?([a-z][a-zA-Z0-9-]*)["']?\s*:\s*([A-Z][A-Za-z0-9]*)\s*,?\s*$/.exec(line);
    if (ent) entries.set(ent[1], ent[2]);
  }
  return { imports, entries };
}

/**
 * 変更セットを検証する。
 * @param changes エージェントが提案した変更
 * @param current 現在の evolving/ 配下の全ファイル（path -> content）
 */
export function validateChangeset(
  changes: Change[],
  current: Record<string, string>,
): ValidationResult {
  const errors: string[] = [];

  if (!Array.isArray(changes) || changes.length === 0) {
    return { ok: false, errors: ["変更が空です"] };
  }
  if (changes.length > MAX_CHANGESET_FILES) {
    return {
      ok: false,
      errors: [`1回で変更できるのは ${MAX_CHANGESET_FILES} ファイルまでです（${changes.length} 件）`],
    };
  }

  const seen = new Set<string>();
  let totalBytes = 0;

  // --- 層1: パスと容量 ---
  for (const change of changes) {
    const path = String(change.path ?? "");
    if (seen.has(path)) {
      errors.push(`${path} が変更セット内で重複しています`);
      continue;
    }
    seen.add(path);

    const verdict = change.action === "delete" ? checkDeletable(path) : checkPath(path);
    if (!verdict.ok) {
      errors.push(`${path || "(パス未指定)"}: ${verdict.reason}`);
      continue;
    }

    if (change.action === "write") {
      const content = change.content;
      if (typeof content !== "string") {
        errors.push(`${path}: content が文字列ではありません`);
        continue;
      }
      const bytes = byteLength(content);
      if (bytes > MAX_FILE_BYTES) {
        errors.push(`${path}: ファイルが大きすぎます (${bytes} > ${MAX_FILE_BYTES} バイト)`);
        continue;
      }
      totalBytes += bytes;
    } else if (change.action !== "delete") {
      errors.push(`${path}: action は write か delete のみです`);
    }
  }

  if (totalBytes > MAX_CHANGESET_BYTES) {
    errors.push(`変更セット全体が大きすぎます (${totalBytes} > ${MAX_CHANGESET_BYTES} バイト)`);
  }
  if (errors.length > 0) return { ok: false, errors };

  // --- 層2/3/4: 内容の検証 ---
  for (const change of changes) {
    if (change.action !== "write") continue;
    const { path } = change;
    const content = change.content as string;

    if (path === REGISTRY_PATH) {
      for (const v of analyzeRegistry(content)) {
        errors.push(`${path}:${v.line} ${v.rule}${v.snippet ? ` — ${v.snippet}` : ""}`);
      }
    } else if (path.endsWith(".tsx")) {
      for (const v of analyzePanel(path, content)) {
        errors.push(`${path}:${v.line} ${v.rule}${v.snippet ? ` — ${v.snippet}` : ""}`);
      }
    }

    const schema = validateStructuredFile(path, content);
    if (!schema.ok) errors.push(...schema.errors.map((e) => `${path}: ${e}`));

    if (path === "evolving/persona.md") {
      const shield = shieldPersona(content);
      if (!shield.ok) errors.push(`${path}: ${shield.reason}`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  // --- 適用後の整合性（マニフェスト / 登録簿 / パネル実体の三者一致）---
  const next: Record<string, string> = { ...current };
  for (const change of changes) {
    if (change.action === "delete") delete next[change.path];
    else next[change.path] = change.content as string;
  }

  const registrySource = next[REGISTRY_PATH];
  const manifestSource = next[MANIFEST_PATH];
  if (!registrySource) errors.push(`${REGISTRY_PATH} が存在しません`);
  if (!manifestSource) errors.push(`${MANIFEST_PATH} が存在しません`);

  if (registrySource && manifestSource) {
    const { imports, entries } = parseRegistry(registrySource);

    for (const name of imports) {
      const file = `evolving/panels/${name}.tsx`;
      if (!(file in next)) {
        errors.push(`${REGISTRY_PATH} が ${file} を import していますが、そのファイルがありません`);
      }
    }
    for (const [key, comp] of entries) {
      if (!imports.has(comp)) {
        errors.push(`${REGISTRY_PATH}: '${key}' が参照する ${comp} が import されていません`);
      }
    }

    const parsedManifest = ManifestSchema.safeParse(JSON.parse(manifestSource));
    if (parsedManifest.success) {
      for (const panel of parsedManifest.data.panels) {
        if (!entries.has(panel.id)) {
          errors.push(
            `manifest.json のパネル '${panel.id}' が ${REGISTRY_PATH} に登録されていません`,
          );
        }
      }
    }

    // 孤児パネル（実体はあるが登録簿にない）を掃除漏れとして通知する
    const registeredFiles = new Set([...imports].map((n) => `evolving/panels/${n}.tsx`));
    for (const path of Object.keys(next)) {
      if (path.startsWith("evolving/panels/") && path.endsWith(".tsx") && !registeredFiles.has(path)) {
        errors.push(`${path} が ${REGISTRY_PATH} から参照されていません（登録するか削除してください）`);
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, changes };
}
