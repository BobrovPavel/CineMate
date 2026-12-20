import type { Metadata, Viewport } from "next";
import { Onest, Unbounded } from "next/font/google";
import { NewYearProvider } from "@/components/NewYearProvider";
import { Nav } from "@/components/Nav";
import { SnowLayer } from "@/components/SnowLayer";
import { THEME_COLORS, siteUrl } from "@/lib/brand";
import { translate } from "@/lib/i18n";
import { LocaleProvider } from "@/lib/LocaleProvider";
import { getServerLanguage, getServerPath } from "@/lib/serverLocale";
import { LangPrompt } from "@/components/LangPrompt";
import { DEFAULT_LANG, localePath } from "@/lib/langPath";
import { PROMPT_COOKIE, shouldShowRussianPrompt } from "@/lib/langRouting";
import { LANG_COOKIE, LANGUAGES } from "@/lib/locale";
import { cookies, headers } from "next/headers";
import { getServerTheme } from "@/lib/serverTheme";
import "../globals.css";

const unbounded = Unbounded({
  subsets: ["latin", "cyrillic"],
  display: "swap",
  variable: "--font-unbounded",
});
const onest = Onest({
  subsets: ["latin", "cyrillic"],
  display: "swap",
  variable: "--font-onest",
});

export function generateStaticParams() {
  return LANGUAGES.map(({ code }) => ({ lang: code }));
}

export const dynamicParams = false;

/** Every page names both versions and itself (`hreflang`, `x-default` is the English one). */
export async function generateMetadata(): Promise<Metadata> {
  const lang = await getServerLanguage();
  const path = await getServerPath();
  const t = translate(lang);
  const languages: Record<string, string> = Object.fromEntries(
    LANGUAGES.map(({ code }) => [code, localePath(code, path)]),
  );
  languages["x-default"] = localePath(DEFAULT_LANG, path);
  // Login links hold a secret in the path: it must not appear in the page head.
  const secret = path.startsWith("/login/");
  return {
    metadataBase: siteUrl(),
    title: t("meta.title"),
    description: t("meta.description"),
    ...(secret ? {} : { alternates: { canonical: localePath(lang, path), languages } }),
  };
}

/** The theme comes from a cookie, not the system, so one theme-color matches the rendered page. */
export async function generateViewport(): Promise<Viewport> {
  return { themeColor: THEME_COLORS[await getServerTheme()] };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [lang, theme, cookieStore, headerStore] = await Promise.all([
    getServerLanguage(),
    getServerTheme(),
    cookies(),
    headers(),
  ]);
  const t = translate(lang);
  // Visible from the first paint: the server knows the cookies and the browser language.
  const russianPrompt = shouldShowRussianPrompt({
    pageLang: lang,
    acceptLanguage: headerStore.get("accept-language"),
    cookieLang: cookieStore.get(LANG_COOKIE)?.value,
    promptCookie: cookieStore.get(PROMPT_COOKIE)?.value,
  });
  return (
    <html lang={lang} data-theme={theme} className={`${unbounded.variable} ${onest.variable}`}>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <LocaleProvider lang={lang}>
          <NewYearProvider>
            <SnowLayer />
            {russianPrompt && <LangPrompt />}
            <Nav theme={theme} />
            <div className="relative flex-1">{children}</div>
          </NewYearProvider>
        </LocaleProvider>
        <footer className="relative border-t border-line px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] text-small text-ink-3 md:pb-6">
          <p className="mx-auto max-w-2xl">
            {t("footer.data")}{" "}
            <a
              className="text-accent underline"
              href="https://grouplens.org/datasets/movielens/"
              target="_blank"
              rel="noopener noreferrer"
            >
              MovieLens (GroupLens)
            </a>
            . {t("footer.tmdbIntro")} This product uses the{" "}
            <a
              className="text-accent underline"
              href="https://www.themoviedb.org/"
              target="_blank"
              rel="noopener noreferrer"
            >
              TMDB
            </a>{" "}
            API but is not endorsed or certified by TMDB.
          </p>
          <p className="mx-auto mt-2 max-w-2xl">
            {t("footer.imdb")}{" "}
            <a
              className="text-accent underline"
              href="https://www.imdb.com/"
              target="_blank"
              rel="noopener noreferrer"
            >
              IMDb
            </a>
            .
          </p>
          <a
            className="mx-auto mt-3 block max-w-2xl"
            href="https://www.themoviedb.org/"
            target="_blank"
            rel="noopener noreferrer"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/tmdb-logo.svg" alt="TMDB" className="h-3.5 w-auto" />
          </a>
        </footer>
      </body>
    </html>
  );
}
