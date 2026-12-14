import { describe, expect, it } from "vitest";

import { isPlainClick, splitToastMessage } from "./toastLink";

describe("splitToastMessage", () => {
  it("puts the link inside the sentence", () => {
    expect(splitToastMessage("Добавили в «Буду смотреть»", "Буду смотреть")).toEqual({
      before: "Добавили в «",
      link: "Буду смотреть",
      after: "»",
    });
    expect(splitToastMessage("Added to Watchlist", "Watchlist")).toEqual({
      before: "Added to ",
      link: "Watchlist",
      after: "",
    });
  });

  it("puts the link last when the message does not contain it", () => {
    expect(splitToastMessage("Saved", "Open")).toEqual({ before: "Saved", link: "Open", after: "" });
  });
});

describe("isPlainClick", () => {
  const base = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  it("is true only for a primary click without modifiers", () => {
    expect(isPlainClick(base)).toBe(true);
    expect(isPlainClick({ ...base, ctrlKey: true })).toBe(false);
    expect(isPlainClick({ ...base, button: 1 })).toBe(false);
  });
});
