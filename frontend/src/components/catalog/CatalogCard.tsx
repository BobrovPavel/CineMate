import { AppLink } from "@/components/ui/AppLink";

import { CatalogReactions } from "@/components/catalog/CatalogReactions";
import type { CatalogItem } from "@/lib/catalog";
import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { moviePath } from "@/lib/movieSlug";
import { tmdbImage } from "@/lib/tmdbImage";

function ratingText(r: CatalogItem["ratings"][number], lang: Lang): string {
  if (r.scale === "%") return `${r.label} ${Math.round(r.value)}%`;
  const value = r.value.toFixed(1);
  return `${r.label} ${lang === "ru" ? value.replace(".", ",") : value}`;
}

/** A movie in a selection: poster, title, year, ratings, a link to its page and the reactions. */
export function CatalogCard({
  item,
  lang,
  onSaved,
}: {
  item: CatalogItem;
  lang: Lang;
  onSaved: () => void;
}) {
  const t = translate(lang);
  const href = localePath(
    lang,
    moviePath(item.id, { title: item.title_en, original_title: item.original_title }),
  );
  const chips = [
    ...(item.cinemate
      ? [t("catalog.likedBy", { percent: Math.round(item.cinemate.like_percent) })]
      : []),
    ...item.ratings.map((r) => ratingText(r, lang)),
  ];
  return (
    <li className="flex flex-col gap-2">
      <AppLink prefetchOnHover href={href} className="flex flex-col gap-2">
        {item.poster_path && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={tmdbImage(item.poster_path, "w342")}
            alt=""
            loading="lazy"
            width={160}
            height={240}
            className="aspect-[2/3] w-full rounded-lg bg-surface-3 object-cover"
          />
        )}
        <span className="text-small font-medium break-words text-ink">
          {item.title}
          {item.year ? ` (${item.year})` : ""}
        </span>
      </AppLink>
      {chips.length > 0 && <p className="text-caption text-ink-2">{chips.join(" · ")}</p>}
      <CatalogReactions movieId={item.id} onSaved={onSaved} />
    </li>
  );
}
