/**
 * 可変ファイルを「必ず検証してから」読み込む入口。
 *
 * これらはビルド時に静的 import される（= 今デプロイされている版が映る）。
 * 書き込み時にも検証しているが、ここでも再検証する。
 * theme の値は CSS に流し込まれる唯一の経路なので、二重に守る価値がある。
 */
import rawTheme from "@/evolving/theme.json";
import rawManifest from "@/evolving/manifest.json";
import { ManifestSchema, ThemeSchema, type Manifest, type Theme } from "./guardrails/schema";

const FALLBACK_THEME: Theme = {
  bg: "#0b0e14",
  surface: "#141922",
  border: "#242c3a",
  text: "#e6edf7",
  muted: "#8b97ab",
  accent: "#6ee7b7",
  accentText: "#062018",
  radius: "16px",
  fontFamily: "sans",
};

const FALLBACK_MANIFEST: Manifest = {
  version: 0,
  title: "自己進化エージェント",
  tagline: "設定ファイルの読み込みに失敗しました",
  greeting: "こんにちは。",
  panels: [],
};

const themeResult = ThemeSchema.safeParse(rawTheme);
if (!themeResult.success) console.error("[loaders] theme.json が不正です", themeResult.error.issues);
export const theme: Theme = themeResult.success ? themeResult.data : FALLBACK_THEME;

const manifestResult = ManifestSchema.safeParse(rawManifest);
if (!manifestResult.success) {
  console.error("[loaders] manifest.json が不正です", manifestResult.error.issues);
}
export const manifest: Manifest = manifestResult.success ? manifestResult.data : FALLBACK_MANIFEST;

const FONT_STACKS: Record<Theme["fontFamily"], string> = {
  sans: 'ui-sans-serif, system-ui, -apple-system, "Hiragino Kaku Gothic ProN", "Noto Sans JP", Meiryo, sans-serif',
  serif: 'ui-serif, Georgia, "Hiragino Mincho ProN", "Noto Serif JP", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, "Noto Sans Mono", monospace',
};

/** theme を CSS 変数の宣言に変換する。値は HEX / px / 列挙に検証済み。 */
export function themeCss(t: Theme = theme): string {
  return [
    ":root{",
    `--bg:${t.bg};`,
    `--surface:${t.surface};`,
    `--border:${t.border};`,
    `--text:${t.text};`,
    `--muted:${t.muted};`,
    `--accent:${t.accent};`,
    `--accent-text:${t.accentText};`,
    `--radius:${t.radius};`,
    `--font:${FONT_STACKS[t.fontFamily]};`,
    "}",
  ].join("");
}
