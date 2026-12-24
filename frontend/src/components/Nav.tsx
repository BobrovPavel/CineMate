"use client";

import { LayoutGrid, Popcorn, Search, UserRound, type LucideIcon } from "lucide-react";
import { AppLink } from "@/components/ui/AppLink";
import { usePathname } from "next/navigation";

import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Garland } from "@/components/Garland";
import { Logo } from "@/components/Logo";
import { useNewYear } from "@/components/NewYearProvider";
import { SnowSwitch } from "@/components/SnowSwitch";
import { ThemeSwitcher } from "@/components/ThemeSwitcher";
import { useHref, useT } from "@/lib/LocaleProvider";
import { splitLangPath } from "@/lib/langPath";
import type { MessageKey } from "@/lib/i18n";
import { navTabActive } from "@/lib/navActive";
import { isReturning, useMe } from "@/lib/useRatedCount";

const LINKS: { href: string; label: MessageKey; Icon: LucideIcon }[] = [
  { href: "/recommendations", label: "nav.recommendations", Icon: Popcorn },
  { href: "/movies", label: "nav.browse", Icon: LayoutGrid },
  { href: "/search", label: "nav.search", Icon: Search },
  { href: "/profile", label: "nav.profile", Icon: UserRound },
];

/** Onboarding is a focus mode (no navigation); the home page shows only logo and language
 *  until the visitor has ratings (DESIGN.md section 18.6). */
export function Nav() {
  const { path: pathname } = splitLangPath(usePathname());
  const toHref = useHref();
  const t = useT();
  const me = useMe();
  const { enabled: newYear } = useNewYear();
  const rated = me ? me.rated_count : null;
  // "Save your profile" stays visible on the tab until the profile has a way in.
  const unsaved = me !== null && me.saved === false;
  if (pathname.startsWith("/onboarding")) return null;
  const withLinks = pathname !== "/" || isReturning(rated);
  return (
    <>
      <header className="glass sticky top-0 z-20 border-b">
        <div className="mx-auto flex h-16 max-w-300 items-center justify-between gap-4 px-4 md:px-6 xl:px-8">
          <AppLink
            href={toHref("/")}
            aria-label="CineMate"
            className="inline-flex min-h-11 items-center"
          >
            {newYear && (
              <span aria-hidden="true" className="mr-1.5 hidden text-h2 sm:inline">
                🎄
              </span>
            )}
            <Logo />
          </AppLink>
          {withLinks && (
            <nav aria-label={t("nav.label")} className="hidden flex-1 md:block">
              <ul className="flex gap-2">
                {LINKS.map(({ href, label }) => {
                  const current = navTabActive(href, pathname);
                  return (
                    <li key={href}>
                      <AppLink
                        href={toHref(href)}
                        aria-current={current ? "page" : undefined}
                        className={`inline-flex min-h-11 items-center rounded-full px-4 text-small font-medium transition-colors duration-150 hover:bg-hover ${
                          current ? "text-ink" : "text-ink-2"
                        }`}
                      >
                        {t(label)}
                        {unsaved && href === "/profile" && <UnsavedDot />}
                      </AppLink>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
          <div className="flex shrink-0 items-center gap-1">
            <SnowSwitch />
            <ThemeSwitcher />
            <LanguageSwitcher compact={newYear} />
          </div>
        </div>
        <Garland />
      </header>
      {withLinks && (
        <nav
          aria-label={t("nav.label")}
          className="glass fixed inset-x-0 bottom-0 z-20 border-t pb-[env(safe-area-inset-bottom)] md:hidden"
        >
          <ul className="grid h-16 grid-cols-4">
            {LINKS.map(({ href, label, Icon }) => {
              const current = navTabActive(href, pathname);
              return (
                <li key={href}>
                  <AppLink
                    href={toHref(href)}
                    aria-current={current ? "page" : undefined}
                    className={`flex h-full flex-col items-center justify-center gap-0.5 text-caption font-medium ${
                      current ? "text-ink" : "text-ink-3"
                    }`}
                  >
                    <span className="relative">
                      <Icon
                        aria-hidden="true"
                        size={24}
                        className={current ? "text-accent" : undefined}
                      />
                      {unsaved && href === "/profile" && <UnsavedDot corner />}
                    </span>
                    {t(label)}
                  </AppLink>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </>
  );
}

/** A small mark on the "Profile" tab while the profile is not saved. */
function UnsavedDot({ corner = false }: { corner?: boolean }) {
  const t = useT();
  return (
    <>
      <span
        aria-hidden="true"
        data-testid="unsaved-dot"
        className={`inline-block size-2 rounded-full bg-accent ${
          corner ? "absolute -top-0.5 -right-1" : "ml-2"
        }`}
      />
      <span className="sr-only">{t("nav.profileUnsaved")}</span>
    </>
  );
}
