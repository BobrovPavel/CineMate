import Link from "next/link";

import { translate } from "@/lib/i18n";
import { localePath } from "@/lib/langPath";
import { getServerLanguage } from "@/lib/serverLocale";

export default async function NotFound() {
  const lang = await getServerLanguage();
  const t = translate(lang);
  return (
    <main className="mx-auto max-w-2xl px-4 py-16 text-center">
      <h1 className="font-display text-h1 font-semibold text-ink">{t("notFound.title")}</h1>
      <Link className="mt-6 inline-block text-accent underline" href={localePath(lang, "/")}>
        {t("notFound.home")}
      </Link>
    </main>
  );
}
