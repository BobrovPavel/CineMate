"use client";

import { Moon, Sun, SunMoon, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { HeaderMenu } from "@/components/HeaderMenu";
import { useT } from "@/lib/LocaleProvider";
import type { MessageKey } from "@/lib/i18n";
import { THEMES, setTheme, type Theme } from "@/lib/theme";

const ICONS: Record<Theme, LucideIcon> = { dark: Moon, light: Sun, system: SunMoon };
const LABELS: Record<Theme, MessageKey> = {
  dark: "theme.dark",
  light: "theme.light",
  system: "theme.system",
};

/** The theme comes from the server (cookie), so the button matches the rendered page. */
export function ThemeSwitcher({ initial }: { initial: Theme }) {
  const t = useT();
  const [theme, setCurrent] = useState<Theme>(initial);
  const Icon = ICONS[theme];
  return (
    <HeaderMenu
      buttonLabel={`${t("nav.theme")}: ${t(LABELS[theme])}`}
      listLabel={t("nav.theme")}
      buttonClassName="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
      buttonContent={<Icon aria-hidden="true" size={20} />}
      items={THEMES.map((id) => {
        const ItemIcon = ICONS[id];
        return {
          id,
          label: (
            <>
              <ItemIcon aria-hidden="true" size={18} />
              <span>{t(LABELS[id])}</span>
            </>
          ),
        };
      })}
      currentIndex={THEMES.indexOf(theme)}
      onChoose={(index) => {
        setTheme(THEMES[index]);
        setCurrent(THEMES[index]);
      }}
    />
  );
}
