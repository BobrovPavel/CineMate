import type { Theme } from "@/lib/theme";

/**
 * Browser-chrome colours: theme-color meta and the web manifest. They must equal `--canvas` in
 * globals.css (checked by designTokens.test.ts), DESIGN.md section 4.
 */
export const THEME_COLORS: Record<Theme, string> = {
  dark: "#0B0B10",
  light: "#F6F6F9",
};

/** The manifest has one colour for both themes: the default (dark) canvas. */
export const MANIFEST_COLOR = THEME_COLORS.dark;

const DEFAULT_SITE_URL = "https://mycinemate.com";

/** Public origin for absolute og:image addresses; override with NEXT_PUBLIC_SITE_URL. */
export function siteUrl(): URL {
  const raw = process.env.NEXT_PUBLIC_SITE_URL;
  try {
    return new URL(raw && raw.trim() !== "" ? raw : DEFAULT_SITE_URL);
  } catch {
    return new URL(DEFAULT_SITE_URL);
  }
}
