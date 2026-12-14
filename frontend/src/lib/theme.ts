/** The one list of interface themes. */
export const THEMES = ["dark", "light"] as const;
export type Theme = (typeof THEMES)[number];

export const DEFAULT_THEME: Theme = "dark";
export const THEME_COOKIE = "cinemate_theme";
export const THEME_COOKIE_MAX_AGE = 365 * 24 * 3600;

export function isTheme(value: string | null | undefined): value is Theme {
  return THEMES.some((t) => t === value);
}

/** A valid cookie value, else dark (DESIGN.md section 3). The retired "system" value reads as dark. */
export function pickTheme(cookieTheme: string | null | undefined): Theme {
  return isTheme(cookieTheme) ? cookieTheme : DEFAULT_THEME;
}

/** The other theme: what one click on the switch selects. */
export function toggleTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}

export function themeCookie(theme: Theme): string {
  return `${THEME_COOKIE}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax`;
}

/** Remember the choice for a year and apply it at once, without a reload. */
export function setTheme(theme: Theme): void {
  document.cookie = themeCookie(theme);
  document.documentElement.dataset.theme = theme;
}
