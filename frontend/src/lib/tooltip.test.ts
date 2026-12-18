import { describe, expect, it } from "vitest";

import { translate } from "./i18n";
import { describedBy, placeTooltip, wantTooltip } from "./tooltip";

describe("wantTooltip", () => {
  it("RU: not on the list", () => {
    expect(wantTooltip(translate("ru"), false)).toEqual({
      title: "Добавить в «Буду смотреть»",
      text: "Фильм уйдёт из ленты и будет ждать вас в профиле. Похожие фильмы могут чаще попадать в рекомендации.",
    });
  });
  it("RU: on the list", () => {
    expect(wantTooltip(translate("ru"), true)).toEqual({
      title: "Убрать из «Буду смотреть»",
      text: "Фильм снова сможет появиться в ленте.",
    });
  });
  it("EN: not on the list", () => {
    expect(wantTooltip(translate("en"), false)).toEqual({
      title: "Add to Watchlist",
      text: "The movie leaves your feed and waits in your profile. Similar movies may show up more often in your recommendations.",
    });
  });
  it("EN: on the list", () => {
    expect(wantTooltip(translate("en"), true)).toEqual({
      title: "Remove from Watchlist",
      text: "The movie may appear in your feed again.",
    });
  });
});

describe("placeTooltip", () => {
  const viewport = { width: 1280, height: 800 };
  const tip = { width: 280, height: 100 };

  it("goes above, centred, with an 8 px gap", () => {
    const p = placeTooltip({ left: 500, top: 400, width: 44, height: 44 }, tip, viewport);
    expect(p).toEqual({ side: "top", left: 500 + 22 - 140, top: 400 - 8 - 100 });
  });

  it("goes below when there is no room above", () => {
    const p = placeTooltip({ left: 500, top: 60, width: 44, height: 44 }, tip, viewport);
    expect(p.side).toBe("bottom");
    expect(p.top).toBe(60 + 44 + 8);
  });

  it("keeps a 16 px margin above too", () => {
    // 100 + 8 + 16 = 124 is the smallest anchor top that still fits above.
    expect(placeTooltip({ left: 500, top: 124, width: 44, height: 44 }, tip, viewport).side).toBe(
      "top",
    );
    expect(placeTooltip({ left: 500, top: 123, width: 44, height: 44 }, tip, viewport).side).toBe(
      "bottom",
    );
  });

  it("shifts inside the screen at the right edge", () => {
    const p = placeTooltip({ left: 1236, top: 400, width: 44, height: 44 }, tip, viewport);
    expect(p.left).toBe(1280 - 16 - 280);
  });

  it("shifts inside the screen at the left edge", () => {
    const p = placeTooltip({ left: 0, top: 400, width: 44, height: 44 }, tip, viewport);
    expect(p.left).toBe(16);
  });

  it("on a 360 px screen stays within the margins", () => {
    const narrow = { width: 360, height: 640 };
    const p = placeTooltip({ left: 300, top: 300, width: 44, height: 44 }, tip, narrow);
    expect(p.left).toBe(360 - 16 - 280);
    expect(p.left + tip.width).toBeLessThanOrEqual(360 - 16);
  });
});

describe("describedBy", () => {
  it("links the tooltip only when it has a body", () => {
    expect(describedBy("tip", "Body")).toBe("tip");
    expect(describedBy("tip")).toBeUndefined();
    expect(describedBy("tip", "")).toBeUndefined();
  });
});
