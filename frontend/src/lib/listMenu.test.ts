import { describe, expect, it } from "vitest";

import { chosenIndex, initialMenu, menuReducer } from "./listMenu";

const open = { open: true, active: 0 };
const k = (state: typeof open, key: string, current = 0, count = 3) =>
  menuReducer(state, { type: "key", key, current, count });

describe("menuReducer", () => {
  it("toggle opens on the current item and closes", () => {
    const opened = menuReducer(initialMenu(), { type: "toggle", current: 1 });
    expect(opened).toEqual({ open: true, active: 1 });
    expect(menuReducer(opened, { type: "toggle", current: 1 }).open).toBe(false);
  });

  it("arrows move within the list", () => {
    expect(k(open, "ArrowDown").active).toBe(1);
    expect(k({ open: true, active: 2 }, "ArrowDown").active).toBe(2);
    expect(k({ open: true, active: 1 }, "ArrowUp").active).toBe(0);
    expect(k(open, "ArrowUp").active).toBe(0);
    expect(k(open, "End").active).toBe(2);
    expect(k({ open: true, active: 2 }, "Home").active).toBe(0);
  });

  it("arrows and Enter open a closed list on the current item", () => {
    for (const key of ["ArrowDown", "ArrowUp", "Enter", " "]) {
      expect(k(initialMenu(), key, 2)).toEqual({ open: true, active: 2 });
    }
  });

  it("Escape, Tab and close close; other keys change nothing", () => {
    expect(k(open, "Escape").open).toBe(false);
    expect(k(open, "Tab").open).toBe(false);
    expect(menuReducer(open, { type: "close" }).open).toBe(false);
    expect(k(open, "a")).toBe(open);
    expect(k(initialMenu(), "Escape")).toEqual(initialMenu());
  });
});

describe("chosenIndex", () => {
  it("Enter/Space choose the active item unless it is current", () => {
    expect(chosenIndex({ open: true, active: 1 }, "Enter", 0)).toBe(1);
    expect(chosenIndex({ open: true, active: 1 }, " ", 0)).toBe(1);
    expect(chosenIndex({ open: true, active: 1 }, "Enter", 1)).toBeNull();
    expect(chosenIndex({ open: true, active: 1 }, "ArrowDown", 0)).toBeNull();
    expect(chosenIndex({ open: false, active: 1 }, "Enter", 0)).toBeNull();
  });
});
