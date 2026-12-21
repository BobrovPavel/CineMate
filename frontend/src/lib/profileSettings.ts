import type { Me } from "./api";
import type { Lang } from "./locale";

/**
 * The "Language" and "Recommendation base" rows of the profile. They are hidden only for the
 * English audience of the `world` pool; an unknown pool shows nothing yet (no flicker), and the
 * Russian version always keeps them so nobody is left without a way back.
 */
export function showLanguageAndPoolSettings(pool: Me["pool"] | null, lang: Lang): boolean {
  if (pool === null) return false;
  return !(pool === "world" && lang === "en");
}
