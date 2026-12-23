import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Analytics } from "@/components/Analytics";
import { NewYearProvider } from "@/components/NewYearProvider";
import { Nav } from "@/components/Nav";
import { SnowLayer } from "@/components/SnowLayer";
import { THEME_COLORS } from "@/lib/brand";
import { translate } from "@/lib/i18n";
import { LocaleProvider } from "@/lib/LocaleProvider";
import { FooterLinks } from "@/components/links/FooterLinks";
import { LangPromptGate } from "@/components/LangPromptGate";
import { isLang } from "@/lib/locale";
import { AppLink } from "@/components/ui/AppLink";
import { notFound } from "next/navigation";
import { localePath } from "@/lib/langPath";
import { buildBaseMetadata } from "@/lib/siteMetadata";
import { DEFAULT_THEME, themeInitScript } from "@/lib/theme";
import "../globals.css";

// Variable fonts (one file per subset covers every weight), stored in `src/fonts/` so the build
// never goes to the network. `next/font/local` sets `unicode-range` per instance, so each subset is
// its own instance (values must be literals); globals.css joins them into `--font-unbounded` and `--font-onest`.
// Headings only: not preloaded, so the fonts do not compete with the CSS and scripts for the
// first bytes. No size-adjusted fallback: it has no unicode-range and would cover Cyrillic.
const unboundedLatin = localFont({
  src: "../../fonts/Unbounded-latin.woff2",
  weight: "200 900",
  style: "normal",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
  preload: false,
  display: "swap",
  adjustFontFallback: false,
  variable: "--font-unbounded-latin",
});
const unboundedCyrillic = localFont({
  src: "../../fonts/Unbounded-cyrillic.woff2",
  weight: "200 900",
  style: "normal",
  declarations: [
    {
      prop: "unicode-range",
      value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116",
    },
  ],
  preload: false,
  display: "swap",
  adjustFontFallback: false,
  variable: "--font-unbounded-cyrillic",
});
const onestLatin = localFont({
  src: "../../fonts/Onest-latin.woff2",
  weight: "100 900",
  style: "normal",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
  display: "swap",
  adjustFontFallback: false,
  variable: "--font-onest-latin",
});
const onestCyrillic = localFont({
  src: "../../fonts/Onest-cyrillic.woff2",
  weight: "100 900",
  style: "normal",
  declarations: [
    {
      prop: "unicode-range",
      value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116",
    },
  ],
  display: "swap",
  adjustFontFallback: false,
  variable: "--font-onest-cyrillic",
});

type LayoutProps = { children: React.ReactNode; params: Promise<{ lang: string }> };

/** No page is built ahead (the API may not be up at build time): each public page is rendered on
 *  its first request and then served from the cache (ISR). Unknown languages are a 404. */
export function generateStaticParams() {
  return [];
}

export const dynamicParams = true;

/** Same for every visitor of a language, so the cached HTML of any page can use it. Per-page
 *  parts (`hreflang`, `noindex`) come from the pages themselves. */
export async function generateMetadata({ params }: Pick<LayoutProps, "params">): Promise<Metadata> {
  const { lang } = await params;
  return buildBaseMetadata(isLang(lang) ? lang : "en");
}

/** One theme-color for the cached HTML; the inline script in <head> switches it for a light theme. */
export async function generateViewport(): Promise<Viewport> {
  return { themeColor: THEME_COLORS[DEFAULT_THEME] };
}

/** Nothing here reads cookies or headers: the HTML must be identical for every visitor so it can be
 *  cached. The theme, the "Russian version" banner and everything personal are set in the browser. */
export default async function RootLayout({ children, params }: Readonly<LayoutProps>) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = translate(lang);
  return (
    <html
      lang={lang}
      data-theme={DEFAULT_THEME}
      suppressHydrationWarning
      className={`${unboundedLatin.variable} ${unboundedCyrillic.variable} ${onestLatin.variable} ${onestCyrillic.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
      </head>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <LocaleProvider lang={lang}>
          <NewYearProvider>
            <SnowLayer />
            <LangPromptGate />
            <Nav />
            <div className="relative flex-1">{children}</div>
          </NewYearProvider>
        </LocaleProvider>
        <Analytics />
        <footer className="relative border-t border-line px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] text-small text-ink-3 md:pb-6">
          <FooterLinks lang={lang} />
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
          <p className="mx-auto mt-2 max-w-2xl">
            <AppLink className="text-accent underline" href={localePath(lang, "/privacy")}>
              {t("footer.privacy")}
            </AppLink>
          </p>
          <a
            className="mx-auto mt-3 block max-w-2xl"
            href="https://www.themoviedb.org/"
            target="_blank"
            rel="noopener noreferrer"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/tmdb-logo.svg"
              alt="TMDB"
              width={73}
              height={14}
              loading="lazy"
              className="h-3.5 w-auto"
            />
          </a>
        </footer>
      </body>
    </html>
  );
}
