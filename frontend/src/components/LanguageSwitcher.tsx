"use client";

import { HeaderMenu } from "@/components/HeaderMenu";
import { useLocale, useT } from "@/lib/LocaleProvider";
import { LANGUAGES, languageByCode, setLanguage } from "@/lib/locale";

function GlobeIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </svg>
  );
}

/** `compact`: the short code is hidden on very narrow screens, to make room for the extra header button. */
export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const lang = useLocale();
  const current = languageByCode(lang);
  return (
    <HeaderMenu
      buttonLabel={`${t("nav.language")}: ${current.name}`}
      listLabel={t("nav.language")}
      buttonClassName="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full px-3 text-small text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
      buttonContent={
        <>
          <GlobeIcon />
          <span className={compact ? "max-[400px]:hidden" : undefined}>{current.label}</span>
        </>
      }
      showChevron
      items={LANGUAGES.map((language) => ({
        id: language.code,
        lang: language.code,
        label: (
          <>
            <span aria-hidden="true">{language.flag}</span>
            <span>{language.label}</span>
          </>
        ),
      }))}
      currentIndex={LANGUAGES.findIndex((l) => l.code === lang)}
      onChoose={(index) => setLanguage(LANGUAGES[index].code)}
    />
  );
}
