import { AppLink } from "@/components/ui/AppLink";

import { CATALOG_ROOT } from "@/lib/catalog";
import type { CollectionLink } from "@/lib/internalLinks";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";

/** A titled block of links to catalogue pages (server-rendered, plain anchors). */
export function CollectionLinks({
  title,
  links,
  lang,
  className = "",
  allLink,
}: {
  title: string;
  links: CollectionLink[];
  lang: Lang;
  className?: string;
  /** A last link to the whole catalogue, e.g. "All collections". */
  allLink?: string;
}) {
  if (links.length === 0) return null;
  return (
    <section className={`flex flex-col gap-2 ${className}`}>
      <h2 className="text-h2 font-semibold">{title}</h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        {links.map((link) => (
          <li key={link.path}>
            <AppLink href={localePath(lang, link.path)} className="text-small text-ink underline">
              {link.label}
            </AppLink>
          </li>
        ))}
        {allLink && (
          <li>
            <AppLink
              href={localePath(lang, CATALOG_ROOT)}
              className="text-small font-medium text-accent underline"
            >
              {allLink}
            </AppLink>
          </li>
        )}
      </ul>
    </section>
  );
}
