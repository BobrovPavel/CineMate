"use client";

import { useLayoutEffect } from "react";

import { AppLink } from "@/components/ui/AppLink";

import { useHref, useT } from "@/lib/LocaleProvider";
import { applySavedTheme, themeInitScript } from "@/lib/theme";

/** A client component: the language comes from the layout's provider, so the 404 needs no request
 *  headers (reading them would make every page of the layout dynamic, i.e. uncacheable). */
export default function NotFound() {
  const t = useT();
  const toHref = useHref();
  // The browser renders the 404 itself and skips the layout's inline theme script: apply the saved
  // theme here (before paint), and keep the same script in the markup for the server-rendered HTML.
  useLayoutEffect(applySavedTheme, []);
  return (
    <main className="mx-auto max-w-2xl px-4 py-16 text-center">
      <script dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
      <h1 className="font-display text-h1 font-semibold text-ink">{t("notFound.title")}</h1>
      <AppLink className="mt-6 inline-block text-link underline" href={toHref("/")}>
        {t("notFound.home")}
      </AppLink>
    </main>
  );
}
