import { describe, expect, it } from "vitest";

import { showLanguageAndPoolSettings } from "./profileSettings";

describe("showLanguageAndPoolSettings", () => {
  it("hides both rows for the world pool in English", () => {
    expect(showLanguageAndPoolSettings("world", "en")).toBe(false);
  });

  it("shows them for the ru pool in English", () => {
    expect(showLanguageAndPoolSettings("ru", "en")).toBe(true);
  });

  it("shows them in the Russian version for any pool", () => {
    expect(showLanguageAndPoolSettings("world", "ru")).toBe(true);
    expect(showLanguageAndPoolSettings("ru", "ru")).toBe(true);
  });

  it("draws nothing while the pool is unknown", () => {
    expect(showLanguageAndPoolSettings(null, "en")).toBe(false);
    expect(showLanguageAndPoolSettings(null, "ru")).toBe(false);
  });
});
