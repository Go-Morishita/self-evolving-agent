/**
 * ガードレール層 3: 構造化ファイルのスキーマ検証
 *
 * theme.json の値は CSS 変数に流し込まれるため、色は厳密な HEX のみ許可する
 * （url(...) や expression(...) 等の CSS 注入を防ぐ）。
 */
import { z } from "zod";
import { MAX_PANELS } from "./paths";

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "色は #rrggbb 形式の HEX のみ使えます");

export const ThemeSchema = z.strictObject({
  bg: hex,
  surface: hex,
  border: hex,
  text: hex,
  muted: hex,
  accent: hex,
  accentText: hex,
  radius: z.string().regex(/^\d{1,2}px$/, "radius は 0px〜99px の形式です"),
  fontFamily: z.enum(["sans", "serif", "mono"]),
});
export type Theme = z.infer<typeof ThemeSchema>;

const panelId = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9-]{0,39}$/, "パネル ID は小文字始まりの英数字とハイフンのみです");

export const ManifestSchema = z.strictObject({
  version: z.number().int().min(1),
  title: z.string().min(1).max(60),
  tagline: z.string().max(140),
  greeting: z.string().max(300),
  panels: z
    .array(
      z.strictObject({
        id: panelId,
        title: z.string().min(1).max(60),
        span: z.enum(["full", "half"]),
      }),
    )
    .max(MAX_PANELS),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const MAX_PERSONA_CHARS = 1500;

export type SchemaVerdict = { ok: true } | { ok: false; errors: string[] };

function toVerdict(result: { success: boolean; error?: z.ZodError }): SchemaVerdict {
  if (result.success || !result.error) return { ok: true };
  return {
    ok: false,
    errors: result.error.issues.map(
      (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
    ),
  };
}

export function validateStructuredFile(path: string, content: string): SchemaVerdict {
  if (path === "evolving/persona.md") {
    if (content.length > MAX_PERSONA_CHARS) {
      return { ok: false, errors: [`persona.md は ${MAX_PERSONA_CHARS} 文字以内にしてください`] };
    }
    return { ok: true };
  }

  if (!path.endsWith(".json")) return { ok: true };

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (e) {
    return { ok: false, errors: [`JSON として解釈できません: ${(e as Error).message}`] };
  }

  if (path === "evolving/theme.json") return toVerdict(ThemeSchema.safeParse(parsed));
  if (path === "evolving/manifest.json") return toVerdict(ManifestSchema.safeParse(parsed));
  return { ok: true };
}
