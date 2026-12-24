import { AppLink } from "@/components/ui/AppLink";

import type { MovieType } from "@/lib/catalog";
import { translate } from "@/lib/i18n";
import type { Lang } from "@/lib/locale";

const base =
  "press inline-flex h-11 min-w-28 items-center justify-center rounded-full px-5 text-body font-medium";

/** «Movies / Series»: two sections of the catalogue. Both are plain links (the addresses are
 *  built by the caller, with the filters of the page carried over), so crawlers follow them. */
export function SectionSwitch({
  current,
  movies,
  series,
  lang,
}: {
  current: MovieType;
  /** Localised addresses of the same selection in each section. */
  movies: string;
  series: string;
  lang: Lang;
}) {
  const t = translate(lang);
  const item = (type: MovieType, href: string, label: string) => (
    <AppLink
      key={type}
      href={href}
      aria-current={current === type ? "page" : undefined}
      className={`${base} ${
        current === type
          ? "bg-accent-strong text-on-accent"
          : "border border-line-strong bg-surface-2 text-ink"
      }`}
    >
      {label}
    </AppLink>
  );
  return (
    <nav aria-label={t("catalog.filter.type")} className="flex flex-wrap gap-2">
      {item("movie", movies, t("catalog.type.movie"))}
      {item("tv", series, t("catalog.type.tv"))}
    </nav>
  );
}
