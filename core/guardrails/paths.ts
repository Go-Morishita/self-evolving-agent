/**
 * ガードレール層 1: パス許可リスト
 *
 * 自己進化ハーネスにおける最重要の防壁。
 * エージェントが「自分を縛るルール自体」を書き換えられないことを、
 * プロンプトではなく決定論的なパス判定で保証する。
 *
 * 許可されるのは `evolving/` 配下の限られた形のファイルのみ。
 * core/ app/ components/ next.config.ts package.json .env などは一切書けない。
 */

export const WRITABLE_ROOT = "evolving/";

const ALLOWED_PATHS: { re: RegExp; label: string }[] = [
  { re: /^evolving\/manifest\.json$/, label: "パネル構成マニフェスト" },
  { re: /^evolving\/theme\.json$/, label: "テーマ" },
  { re: /^evolving\/persona\.md$/, label: "ペルソナ" },
  { re: /^evolving\/panels\/index\.ts$/, label: "パネル登録簿" },
  { re: /^evolving\/panels\/[A-Z][A-Za-z0-9]{0,39}\.tsx$/, label: "パネル本体" },
];

/** 1ファイルあたりの上限バイト数。 */
export const MAX_FILE_BYTES = 40 * 1024;
/** 1回の変更セット全体の上限バイト数。 */
export const MAX_CHANGESET_BYTES = 200 * 1024;
/** 1回の変更セットの最大ファイル数。 */
export const MAX_CHANGESET_FILES = 12;
/** パネルの最大数（無限増殖の防止）。 */
export const MAX_PANELS = 24;

export type PathVerdict = { ok: true; label: string } | { ok: false; reason: string };

export function checkPath(rawPath: string): PathVerdict {
  const path = String(rawPath ?? "");

  if (!path) return { ok: false, reason: "パスが空です" };
  if (path.length > 120) return { ok: false, reason: "パスが長すぎます" };
  if (!/^[\x20-\x7e]+$/.test(path)) {
    return { ok: false, reason: "パスに使用できない文字が含まれています" };
  }
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    return { ok: false, reason: "絶対パスは書き込めません" };
  }
  if (path.includes("\\")) return { ok: false, reason: "バックスラッシュは使えません" };
  if (path.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) {
    return { ok: false, reason: "パス階層の遡上 (..) は禁止されています" };
  }
  if (!path.startsWith(WRITABLE_ROOT)) {
    return {
      ok: false,
      reason: `書き込みは ${WRITABLE_ROOT} 配下のみ許可されています（ハーネス自身の改変は不可）`,
    };
  }

  const hit = ALLOWED_PATHS.find((entry) => entry.re.test(path));
  if (!hit) {
    return {
      ok: false,
      reason:
        `${path} は許可された形式ではありません。` +
        `使えるのは evolving/manifest.json, evolving/theme.json, evolving/persona.md, ` +
        `evolving/panels/index.ts, evolving/panels/<PascalCase>.tsx だけです`,
    };
  }
  return { ok: true, label: hit.label };
}

/** 削除して良いのはパネル本体だけ（骨格ファイルは消せない）。 */
export function checkDeletable(path: string): PathVerdict {
  const verdict = checkPath(path);
  if (!verdict.ok) return verdict;
  if (!/^evolving\/panels\/[A-Z][A-Za-z0-9]*\.tsx$/.test(path)) {
    return { ok: false, reason: `${path} は削除できません（骨格ファイル）` };
  }
  return verdict;
}

export function isReadable(path: string): boolean {
  return checkPath(path).ok;
}
