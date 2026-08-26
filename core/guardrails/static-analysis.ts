/**
 * ガードレール層 2: 生成コードの静的解析
 *
 * `evolving/panels/*.tsx` は 100% クライアントコンポーネントとして描画されるため、
 * 構造的にサーバの秘密・fs・env には到達できない。
 * その上で「ブラウザ内でできる悪さ」（外部送信・DOM 注入・動的コード実行）を潰す。
 */

export type Violation = { line: number; rule: string; snippet: string };

/** import 可能なモジュール（相対パスは別途許可）。 */
const ALLOWED_MODULES = new Set(["react"]);

const BANNED: { re: RegExp; rule: string }[] = [
  // --- 動的コード実行 ---
  { re: /\beval\s*\(/, rule: "eval() は使用できません" },
  { re: /\bnew\s+Function\b/, rule: "new Function() は使用できません" },
  { re: /\bFunction\s*\(\s*['"`]/, rule: "Function コンストラクタは使用できません" },
  { re: /\brequire\s*\(/, rule: "require() は使用できません" },
  { re: /\bimport\s*\(/, rule: "動的 import() は使用できません" },

  // --- サーバ側への越境 ---
  { re: /['"`]use server['"`]/, rule: "'use server' は宣言できません" },
  { re: /\bprocess\s*[.[]/, rule: "process へのアクセスは禁止です" },
  { re: /\bglobalThis\b/, rule: "globalThis へのアクセスは禁止です" },

  // --- 外部通信（情報の持ち出し防止）---
  { re: /\bfetch\s*\(/, rule: "外部通信 (fetch) は禁止です" },
  { re: /\bXMLHttpRequest\b/, rule: "外部通信 (XMLHttpRequest) は禁止です" },
  { re: /\bWebSocket\b/, rule: "外部通信 (WebSocket) は禁止です" },
  { re: /\bEventSource\b/, rule: "外部通信 (EventSource) は禁止です" },
  { re: /\bsendBeacon\b/, rule: "外部通信 (sendBeacon) は禁止です" },
  { re: /\bnavigator\s*\.\s*(geolocation|mediaDevices|clipboard|credentials|bluetooth|usb)\b/, rule: "機微なブラウザ API は使用できません" },
  { re: /\bnew\s+Worker\b/, rule: "Worker は使用できません" },
  { re: /\bserviceWorker\b/i, rule: "ServiceWorker は使用できません" },

  // --- DOM 注入・フィッシング面 ---
  { re: /dangerouslySetInnerHTML/, rule: "dangerouslySetInnerHTML は使用できません" },
  { re: /\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/, rule: "生 HTML の挿入は禁止です" },
  { re: /<\s*(script|iframe|object|embed|link|meta|form|base)\b/i, rule: "危険なタグ (script/iframe/form 等) は使用できません" },
  { re: /\bsrcDoc\b|\bsrcdoc\b/, rule: "srcdoc は使用できません" },
  { re: /javascript\s*:/i, rule: "javascript: スキームは使用できません" },
  { re: /\bdata\s*:\s*text\/html/i, rule: "data:text/html は使用できません" },
  { re: /document\s*\.\s*(cookie|write|domain)\b/, rule: "document.cookie / write は禁止です" },
  { re: /\bwindow\s*\.\s*(open|parent|top|opener|location)\b/, rule: "window のナビゲーション操作は禁止です" },
  { re: /\blocation\s*\.\s*(href|replace|assign)\b/, rule: "location の書き換えは禁止です" },
  { re: /\bpostMessage\s*\(/, rule: "postMessage は使用できません" },
  { re: /<\s*input[^>]*type\s*=\s*['"`]password['"`]/i, rule: "パスワード入力欄は作成できません" },

  { re: /\bas\s+any\b/, rule: "as any は使えません" },
];

/**
 * コメント内でも効いてしまうものは、コメント除去前の生ソースに対して検査する。
 * 型検査の無効化を許すと「ビルドで落ちる」という最後の安全網が外れる。
 */
const RAW_BANNED: { re: RegExp; rule: string }[] = [
  { re: /@ts-(ignore|expect-error|nocheck)/, rule: "TypeScript の検査を無効化する注釈は使えません" },
  { re: /eslint-disable/, rule: "eslint-disable は使えません" },
];

const IMPORT_RE = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/;
const EXPORT_FROM_RE = /^\s*export\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/;

function scanImports(lines: string[]): Violation[] {
  const out: Violation[] = [];
  lines.forEach((line, i) => {
    const m = IMPORT_RE.exec(line) ?? EXPORT_FROM_RE.exec(line);
    if (!m) return;
    const spec = m[1];
    const isRelative = spec.startsWith("./");
    // "./Clock" は許可、"./sub/Clock" や "../core/x" は不許可
    if (isRelative && (spec.includes("..") || spec.slice(2).includes("/"))) {
      out.push({ line: i + 1, rule: "相対 import は同一ディレクトリ内のみです", snippet: line.trim() });
      return;
    }
    if (!isRelative && spec.startsWith(".")) {
      out.push({ line: i + 1, rule: "相対 import は ./ 形式のみです", snippet: line.trim() });
      return;
    }
    if (!isRelative && !ALLOWED_MODULES.has(spec)) {
      out.push({
        line: i + 1,
        rule: `'${spec}' は import できません（許可: react, ./同ディレクトリ）`,
        snippet: line.trim(),
      });
    }
  });
  return out;
}

/** コメント・文字列を大まかに除去して誤検知を減らす。 */
function stripNoise(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(Math.max(0, m.length - p1.length)));
}

export function analyzePanel(path: string, source: string): Violation[] {
  const violations: Violation[] = [];
  const cleaned = stripNoise(source);
  const lines = cleaned.split("\n");
  const rawLines = source.split("\n");

  lines.forEach((line, i) => {
    for (const { re, rule } of BANNED) {
      if (re.test(line)) {
        violations.push({ line: i + 1, rule, snippet: rawLines[i]?.trim().slice(0, 160) ?? "" });
      }
    }
  });

  rawLines.forEach((line, i) => {
    for (const { re, rule } of RAW_BANNED) {
      if (re.test(line)) {
        violations.push({ line: i + 1, rule, snippet: line.trim().slice(0, 160) });
      }
    }
  });

  violations.push(...scanImports(rawLines));

  if (path.endsWith(".tsx") && !/export\s+default\b/.test(cleaned)) {
    violations.push({ line: 1, rule: "パネルは default export が必須です", snippet: "" });
  }

  return violations;
}

/**
 * パネル登録簿 (`evolving/panels/index.ts`) の形を厳密に縛る。
 * ここが自由だと任意コードの実行点になるため、許される行の形を列挙する。
 */
export function analyzeRegistry(source: string): Violation[] {
  const violations = analyzePanel("evolving/panels/index.ts", source).filter(
    (v) => v.rule !== "パネルは default export が必須です",
  );

  const lines = stripNoise(source).split("\n");
  const rawLines = source.split("\n");
  let sawExport = false;

  lines.forEach((line, i) => {
    const t = line.trim();
    if (t === "" || t.startsWith("//")) return;
    const raw = rawLines[i]?.trim().slice(0, 160) ?? "";

    const okShapes = [
      /^import\s+type\s+\{\s*ComponentType\s*\}\s+from\s+["']react["'];?$/,
      /^import\s+[A-Z][A-Za-z0-9]*\s+from\s+["']\.\/[A-Z][A-Za-z0-9]*["'];?$/,
      /^export\s+const\s+panels\s*:\s*Record<string,\s*ComponentType>\s*=\s*\{$/,
      /^[a-z][a-zA-Z0-9-]*\s*:\s*[A-Z][A-Za-z0-9]*\s*,$/,
      /^["'][a-z][a-zA-Z0-9-]*["']\s*:\s*[A-Z][A-Za-z0-9]*\s*,$/,
      /^\};?$/,
    ];
    if (/^export\s+const\s+panels\b/.test(t)) sawExport = true;
    if (!okShapes.some((re) => re.test(t))) {
      violations.push({
        line: i + 1,
        rule: "panels/index.ts は import 行と panels マップ以外を書けません",
        snippet: raw,
      });
    }
  });

  if (!sawExport) {
    violations.push({ line: 1, rule: "export const panels: Record<string, ComponentType> が必要です", snippet: "" });
  }
  return violations;
}
