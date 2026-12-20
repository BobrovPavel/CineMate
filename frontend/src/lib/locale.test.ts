import { describe, expect, it } from "vitest";

import { LANGUAGES, isLang } from "./locale";

describe("LANGUAGES", () => {
  it("isLang принимает коды из списка и отказывает остальным", () => {
    for (const { code } of LANGUAGES) expect(isLang(code)).toBe(true);
    for (const bad of ["de", "", "RU", "ru-RU", null, undefined]) expect(isLang(bad)).toBe(false);
  });
});
