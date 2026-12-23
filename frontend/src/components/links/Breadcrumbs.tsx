import { AppLink } from "@/components/ui/AppLink";

import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";

/** The visible trail; the last item is the current page. The same list goes into `BreadcrumbList`. */
export function Breadcrumbs({
  crumbs,
  lang,
  className = "mb-4",
}: {
  crumbs: { name: string; path: string }[];
  lang: Lang;
  className?: string;
}) {
  return (
    <nav aria-label="breadcrumb" className={className}>
      <ol className="flex flex-wrap gap-2 text-small text-ink-2">
        {crumbs.map((crumb, index) => (
          <li key={crumb.path}>
            {index < crumbs.length - 1 ? (
              <AppLink href={localePath(lang, crumb.path)} className="underline">
                {crumb.name}
              </AppLink>
            ) : (
              <span aria-current="page">{crumb.name}</span>
            )}
            {index < crumbs.length - 1 && " ›"}
          </li>
        ))}
      </ol>
    </nav>
  );
}
