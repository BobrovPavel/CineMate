import type { MetadataRoute } from "next";

import { MANIFEST_COLOR } from "@/lib/brand";
import { localePath } from "@/lib/langPath";
import { translate } from "@/lib/i18n";
import { getServerLanguage } from "@/lib/serverLocale";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const lang = await getServerLanguage();
  const t = translate(lang);
  return {
    name: "CineMate",
    short_name: "CineMate",
    description: t("meta.description"),
    start_url: localePath(lang, "/"),
    display: "standalone",
    background_color: MANIFEST_COLOR,
    theme_color: MANIFEST_COLOR,
    icons: [
      { src: "/icons/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/maskable-icon-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
