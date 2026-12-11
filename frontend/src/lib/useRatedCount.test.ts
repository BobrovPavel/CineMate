import { afterEach, describe, expect, it, vi } from "vitest";

import { isReturning, loadRatedCount } from "./useRatedCount";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

afterEach(() => vi.unstubAllGlobals());

describe("isReturning", () => {
  it("только при наличии оценок", () => {
    expect(isReturning(null)).toBe(false);
    expect(isReturning(0)).toBe(false);
    expect(isReturning(3)).toBe(true);
  });
});

describe("loadRatedCount", () => {
  const stub = (response: Response | Error) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        response instanceof Error
          ? Promise.reject(response)
          : Promise.resolve(response),
      ),
    );

  it("читает число оценок при каждом вызове", async () => {
    stub(
      new Response(JSON.stringify({ user_id: 1, pool: "ru", rated_count: 0 })),
    );
    expect(await loadRatedCount()).toBe(0);
    stub(
      new Response(JSON.stringify({ user_id: 1, pool: "ru", rated_count: 4 })),
    );
    expect(await loadRatedCount()).toBe(4);
  });

  it("0 без сессии и при сбое сети", async () => {
    stub(new Response("{}", { status: 401 }));
    expect(await loadRatedCount()).toBe(0);
    stub(new Error("offline"));
    expect(await loadRatedCount()).toBe(0);
  });
});
