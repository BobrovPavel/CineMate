import { describe, expect, it } from "vitest";

import {
  COUNTRIES,
  LEGACY_COUNTRY_SLUGS,
  countryCodeOfSlug,
  countryName,
  countrySlugOf,
} from "./countries";
import { slugify } from "./movieSlug";

/** The 249 officially assigned ISO 3166-1 alpha-2 codes, plus Kosovo (`XK`), which TMDB uses. */
const ISO = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR " +
  "BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ " +
  "EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW " +
  "GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY " +
  "KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV " +
  "MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY " +
  "QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG " +
  "TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM " +
  "ZW XK"
).split(" ");

describe("the country table", () => {
  it("has the English and Russian name and a unique address part for every ISO code", () => {
    expect(ISO).toHaveLength(250);
    expect(Object.keys(COUNTRIES).sort()).toEqual([...ISO].sort());
    for (const code of ISO) {
      const [en, ru, slug] = COUNTRIES[code];
      expect(en, code).toBeTruthy();
      expect(ru, code).toMatch(/[а-яё]/i);
      expect(slug, code).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
    const slugs = ISO.map((c) => COUNTRIES[c][2]);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("keeps the address parts of all other countries as they were (from the English name)", () => {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    for (const code of ISO) {
      if (["HK", "MO", "PS"].includes(code)) continue;
      expect(countrySlugOf(code), code).toBe(slugify(names.of(code)));
    }
  });

  it("gives Hong Kong, Macao and Palestine short addresses; the long ones still resolve", () => {
    expect(countrySlugOf("HK")).toBe("hong-kong");
    expect(countrySlugOf("MO")).toBe("macao");
    expect(countrySlugOf("PS")).toBe("palestine");
    for (const [old, code] of Object.entries(LEGACY_COUNTRY_SLUGS)) {
      expect(countryCodeOfSlug(old)).toBe(code);
      expect(countryCodeOfSlug(countrySlugOf(code))).toBe(code);
    }
  });

  it("names the countries without Intl, an unknown code stays as it is", () => {
    expect(countryName("HK", "en")).toBe("Hong Kong");
    expect(countryName("PS", "ru")).toBe("Палестина");
    expect(countryName("??", "en")).toBe("??");
    expect(countrySlugOf("??")).toBe("??");
  });
});
