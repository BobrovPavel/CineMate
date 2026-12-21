import Link from "next/link";

import { CATALOG_ROOT } from "@/lib/catalog";
import { translate } from "@/lib/i18n";
import { popularCollections } from "@/lib/internalLinks";
import { localePath } from "@/lib/langPath";
import type { Lang } from "@/lib/locale";
import { fetchCatalogFacets } from "@/lib/serverApi";

const FOOTER_LINKS = 8;

/** Footer links to the main sections of the catalogue; the list alone if the API is unavailable. */
export async function FooterLinks({ lang }: { lang: Lang }) {
  const t = translate(lang);
  const facets = await fetchCatalogFacets();
  const links = facets ? popularCollections(facets, lang, FOOTER_LINKS) : [];
  return (
    <nav aria-label={t("links.catalog")} className="mx-auto mb-4 max-w-2xl">
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        <li>
          <Link className="text-accent underline" href={localePath(lang, CATALOG_ROOT)}>
            {t("catalog.nav")}
          </Link>
        </li>
        {links.map((link) => (
          <li key={link.path}>
            <Link className="text-accent underline" href={localePath(lang, link.path)}>
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
