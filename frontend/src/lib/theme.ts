import { THEME_COLORS } from "./brand";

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

/** The theme saved in a `document.cookie` string; dark without a valid one. */
export function themeFromCookieString(cookies: string): Theme {
  const m = cookies.match(new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`));
  return pickTheme(m?.[1]);
}

/** Re-apply the saved theme. For pages the browser renders itself (the 404): the inline script of
 *  the layout does not run there, so `data-theme` would stay at the default. */
export function applySavedTheme(): void {
  const theme = themeFromCookieString(document.cookie);
  if (document.documentElement.dataset.theme !== theme) {
    document.documentElement.dataset.theme = theme;
  }
  if (theme !== DEFAULT_THEME) syncThemeColor(theme);
}

/** Remember the choice for a year and apply it at once, without a reload. */
export function setTheme(theme: Theme): void {
  document.cookie = themeCookie(theme);
  document.documentElement.dataset.theme = theme;
  syncThemeColor(theme);
}

/** Inline script for <head>: applies the saved theme before the first paint. The HTML is the same
 *  for every visitor (so it can be cached); the cookie is read here, in the browser. */
export function themeInitScript(): string {
  return (
    `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=(dark|light)/);` +
    `var t=m?m[1]:"${DEFAULT_THEME}";document.documentElement.dataset.theme=t;` +
    `if(t!=="${DEFAULT_THEME}"){var c=${JSON.stringify(THEME_COLORS)};` +
    `document.querySelectorAll('meta[name="theme-color"]').forEach(function(e){` +
    `e.content=c[t];e.removeAttribute("media")})}}catch(e){}})();`
  );
}

/** Keep the browser-bar colour in step with a theme chosen by the switch. */
export function syncThemeColor(theme: Theme): void {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
    meta.content = THEME_COLORS[theme];
    return;
  }
  metas.forEach((meta) => {
    meta.content = THEME_COLORS[theme];
    meta.removeAttribute("media");
  });
}
