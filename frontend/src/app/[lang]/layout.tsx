import type { Metadata, Viewport } from "next";
import { Onest, Unbounded } from "next/font/google";
import { Analytics } from "@/components/Analytics";
import { analyticsWebsiteId } from "@/lib/analytics";
import { NewYearProvider } from "@/components/NewYearProvider";
import { Nav } from "@/components/Nav";
import { SnowLayer } from "@/components/SnowLayer";
import { THEME_COLORS } from "@/lib/brand";
import { translate } from "@/lib/i18n";
import { LocaleProvider } from "@/lib/LocaleProvider";
import { LangPromptGate } from "@/components/LangPromptGate";
import { isLang } from "@/lib/locale";
import Link from "next/link";
import { notFound } from "next/navigation";
import { localePath } from "@/lib/langPath";
import { buildBaseMetadata } from "@/lib/siteMetadata";
import { DEFAULT_THEME, themeInitScript } from "@/lib/theme";
import "../globals.css";

// Variable fonts: one file per subset covers every weight (explicit weight lists make the Google
// loader fetch many static files, and it fails on some responses).
const unbounded = Unbounded({
  subsets: ["latin", "cyrillic"],
  // Headings only: not preloaded, so the fonts do not compete with the CSS and scripts for the
  // first bytes; the fallback is size-adjusted, so the swap does not shift the layout.
  preload: false,
  display: "swap",
  variable: "--font-unbounded",
});
const onest = Onest({
  subsets: ["latin", "cyrillic"],
  display: "swap",
  variable: "--font-onest",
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
  const websiteId = analyticsWebsiteId();
  return (
    <html
      lang={lang}
      data-theme={DEFAULT_THEME}
      suppressHydrationWarning
      className={`${unbounded.variable} ${onest.variable}`}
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
        {websiteId && <Analytics websiteId={websiteId} />}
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
          <p className="mx-auto mt-2 max-w-2xl">
            <Link className="text-accent underline" href={localePath(lang, "/privacy")}>
              {t("footer.privacy")}
            </Link>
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
