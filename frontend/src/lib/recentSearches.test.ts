import { describe, expect, it } from "vitest";

import {
  addRecent,
  loadRecent,
  MAX_RECENT_SEARCHES,
  parseRecent,
  removeRecent,
  saveRecent,
} from "./recentSearches";

describe("addRecent", () => {
  it("ставит запрос в начало и убирает повтор без учёта регистра", () => {
    expect(addRecent(["дюна", "Джокер"], "ДЮНА")).toEqual(["ДЮНА", "Джокер"]);
  });

  it("нормализует пробелы и игнорирует пустые запросы", () => {
    expect(addRecent([], "  a   b ")).toEqual(["a b"]);
    const list = ["x"];
    expect(addRecent(list, "   ")).toBe(list);
  });

  it("обрезает список до максимума", () => {
    const list = Array.from({ length: MAX_RECENT_SEARCHES }, (_, i) => `q${i}`);
    const out = addRecent(list, "new");
    expect(out).toHaveLength(MAX_RECENT_SEARCHES);
    expect(out[0]).toBe("new");
    expect(out).not.toContain(`q${MAX_RECENT_SEARCHES - 1}`);
  });
});

describe("removeRecent", () => {
  it("убирает только указанный запрос", () => {
    expect(removeRecent(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("parseRecent", () => {
  it("терпит мусор в хранилище", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("{")).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('["a",1,"",null,"b"]')).toEqual(["a", "b"]);
  });
});

describe("loadRecent / saveRecent", () => {
  it("сохраняет и читает список", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    saveRecent(storage, ["a", "b"]);
    expect(loadRecent(storage)).toEqual(["a", "b"]);
  });

  it("не падает, если хранилище недоступно или бросает", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadRecent(broken)).toEqual([]);
    expect(() => saveRecent(broken, ["a"])).not.toThrow();
    expect(loadRecent(null)).toEqual([]);
    expect(() => saveRecent(null, ["a"])).not.toThrow();
  });
});
