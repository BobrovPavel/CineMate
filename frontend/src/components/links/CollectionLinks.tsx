import { AppLink } from "@/components/ui/AppLink";

import type { CollectionLink } from "@/lib/internalLinks";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";

/** A titled block of links to catalogue pages (server-rendered, plain anchors). */
export function CollectionLinks({
  title,
  links,
  lang,
  className = "",
}: {
  title: string;
  links: CollectionLink[];
  lang: Lang;
  className?: string;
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
      </ul>
    </section>
  );
}
