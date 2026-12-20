import { describe, expect, it, vi } from "vitest";

import {
  browserPrefersRussian,
  decideRoot,
  PROMPT_DISMISSED,
  shouldShowRussianPrompt,
} from "./langRouting";

const pool = (value: string | null) => vi.fn(async () => value);

describe("decideRoot: переадресация только с корня (п. 2)", () => {
  it("cookie en → остаёмся, пул не спрашиваем", async () => {
    const fetchPool = pool("ru");
    expect(await decideRoot({ cookieLang: "en", hasSession: true, fetchPool })).toBe("stay");
    expect(fetchPool).not.toHaveBeenCalled();
  });

  it("cookie ru → /ru, пул не спрашиваем", async () => {
    const fetchPool = pool("world");
    expect(await decideRoot({ cookieLang: "ru", hasSession: false, fetchPool })).toBe(
      "redirect-ru",
    );
    expect(fetchPool).not.toHaveBeenCalled();
  });

  it("нет cookie, сессия с пулом ru → /ru", async () => {
    expect(
      await decideRoot({ cookieLang: undefined, hasSession: true, fetchPool: pool("ru") }),
    ).toBe("redirect-ru");
  });

  it("нет cookie, сессия с пулом world → остаёмся", async () => {
    expect(
      await decideRoot({ cookieLang: undefined, hasSession: true, fetchPool: pool("world") }),
    ).toBe("stay");
  });

  it("нет ни cookie, ни сессии → остаёмся (робот, новый посетитель), API не трогаем", async () => {
    const fetchPool = pool("ru");
    expect(await decideRoot({ cookieLang: undefined, hasSession: false, fetchPool })).toBe("stay");
    expect(fetchPool).not.toHaveBeenCalled();
  });

  it("непонятное значение cookie — как отсутствие", async () => {
    expect(await decideRoot({ cookieLang: "de", hasSession: false, fetchPool: pool("ru") })).toBe(
      "stay",
    );
    expect(await decideRoot({ cookieLang: "de", hasSession: true, fetchPool: pool("ru") })).toBe(
      "redirect-ru",
    );
  });

  it("API недоступен или сессия неизвестна → остаёмся", async () => {
    const broken = vi.fn(async () => {
      throw new Error("down");
    });
    expect(await decideRoot({ cookieLang: null, hasSession: true, fetchPool: broken })).toBe(
      "stay",
    );
    expect(await decideRoot({ cookieLang: null, hasSession: true, fetchPool: pool(null) })).toBe(
      "stay",
    );
  });
});

describe("shouldShowRussianPrompt (п. 5)", () => {
  const base = {
    pageLang: "en",
    acceptLanguage: "ru-RU,ru;q=0.9",
    cookieLang: undefined,
    promptCookie: undefined,
  } as const;

  it("английская страница, русский браузер, ничего не выбрано → плашка", () => {
    expect(shouldShowRussianPrompt(base)).toBe(true);
  });

  it("русская страница → нет", () => {
    expect(shouldShowRussianPrompt({ ...base, pageLang: "ru" })).toBe(false);
  });

  it("есть cookie cinemate_lang (любое значение) → нет", () => {
    expect(shouldShowRussianPrompt({ ...base, cookieLang: "en" })).toBe(false);
    expect(shouldShowRussianPrompt({ ...base, cookieLang: "ru" })).toBe(false);
  });

  it("плашку закрывали → нет", () => {
    expect(shouldShowRussianPrompt({ ...base, promptCookie: PROMPT_DISMISSED })).toBe(false);
  });

  it("браузер не русский → нет", () => {
    expect(shouldShowRussianPrompt({ ...base, acceptLanguage: "en-US,ru;q=0.5" })).toBe(false);
    expect(shouldShowRussianPrompt({ ...base, acceptLanguage: null })).toBe(false);
  });
});

describe("browserPrefersRussian", () => {
  it.each([
    ["ru", true],
    ["ru-RU", true],
    ["RU-ru", true],
    ["ru-RU,ru;q=0.9,en;q=0.8", true],
    ["en-US,ru;q=0.5", false],
    ["ru;q=0", false],
    ["ru;q=abc", false],
    ["rus", false],
    ["*", false],
    ["", false],
    [undefined, false],
  ])("%j -> %s", (header, expected) => {
    expect(browserPrefersRussian(header)).toBe(expected);
  });
});
