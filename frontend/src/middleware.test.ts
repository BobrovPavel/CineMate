import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { config, middleware } from "./middleware";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("API_INTERNAL_URL", "http://api.test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function req(path: string, cookies: Record<string, string | undefined> = {}) {
  const cookie = Object.entries(cookies)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new NextRequest(`http://site.test${path}`, cookie ? { headers: { cookie } } : undefined);
}

function mePool(pool: string) {
  fetchMock.mockResolvedValue(Response.json({ user_id: 1, pool, rated_count: 3 }));
}

/** The URL the app renders: the middleware sets it in this header on a rewrite. */
const rewritten = (response: Response) => response.headers.get("x-middleware-rewrite");
const location = (response: Response) => response.headers.get("location");

describe("корень /", () => {
  it("нет ни cookie, ни сессии → 200 (rewrite на английскую версию), API не трогаем", async () => {
    const response = await middleware(req("/"));
    expect(response.status).toBe(200);
    expect(rewritten(response)).toBe("http://site.test/en");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cinemate_lang=en → остаёмся на /, API не трогаем даже при сессии", async () => {
    const response = await middleware(req("/", { cinemate_lang: "en", cinemate_session: "t" }));
    expect(response.status).toBe(200);
    expect(rewritten(response)).toBe("http://site.test/en");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cinemate_lang=ru → 307 на /ru без общего кеша", async () => {
    const response = await middleware(req("/", { cinemate_lang: "ru" }));
    expect(response.status).toBe(307);
    expect(location(response)).toBe("http://site.test/ru");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("нет cookie, сессия с пулом ru → 307 на /ru без общего кеша", async () => {
    mePool("ru");
    const response = await middleware(req("/", { cinemate_session: "tok" }));
    expect(response.status).toBe(307);
    expect(location(response)).toBe("http://site.test/ru");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://api.test/api/me");
    expect(init.headers.cookie).toBe("cinemate_session=tok");
  });

  it("нет cookie, сессия с пулом world → 200", async () => {
    mePool("world");
    const response = await middleware(req("/", { cinemate_session: "tok" }));
    expect(response.status).toBe(200);
    expect(rewritten(response)).toBe("http://site.test/en");
  });

  it("API упал → 200, не ломаем главную", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    const response = await middleware(req("/", { cinemate_session: "tok" }));
    expect(response.status).toBe(200);
  });

  it("запрос браузера с русским языком без cookie и сессии не переадресуется", async () => {
    const request = new NextRequest("http://site.test/", {
      headers: { "accept-language": "ru-RU,ru;q=0.9" },
    });
    expect((await middleware(request)).status).toBe(200);
  });
});

describe("/ru/… никогда не переадресуется (п. 3)", () => {
  it.each(["/ru", "/ru/", "/ru/recommendations", "/ru/movies/5"])("%s", async (path) => {
    for (const cookies of [
      {},
      { cinemate_lang: "en" },
      { cinemate_lang: "en", cinemate_session: "t" },
      { cinemate_session: "t" },
    ]) {
      const response = await middleware(req(path, cookies));
      expect(response.status).toBe(200);
      expect(location(response)).toBeNull();
      expect(rewritten(response)).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("внутренние страницы без префикса — английские (п. 8)", () => {
  it("с русскими cookie и пулом не переадресуются", async () => {
    mePool("ru");
    for (const cookies of [{ cinemate_lang: "ru" }, { cinemate_session: "t" }]) {
      const response = await middleware(req("/movies/5", cookies));
      expect(response.status).toBe(200);
      expect(rewritten(response)).toBe("http://site.test/en/movies/5");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("сохраняют строку запроса", async () => {
    const response = await middleware(req("/profile?list=want"));
    expect(rewritten(response)).toBe("http://site.test/en/profile?list=want");
  });
});

describe("внутренний префикс /en не публичен", () => {
  it("/en/movies/5 → 308 на /movies/5", async () => {
    const response = await middleware(req("/en/movies/5"));
    expect(response.status).toBe(308);
    expect(location(response)).toBe("http://site.test/movies/5");
  });

  it("/en → 308 на /", async () => {
    const response = await middleware(req("/en"));
    expect(response.status).toBe(308);
    expect(location(response)).toBe("http://site.test/");
  });
});

describe("matcher", () => {
  const re = new RegExp(`^${config.matcher[0]}$`);
  it.each(["/", "/ru", "/movies/5", "/ru/profile"])("%s идёт через middleware", (path) => {
    expect(re.test(path)).toBe(true);
  });
  it.each(["/api/me", "/_next/static/a.js", "/tmdb/t/p/w500/a.jpg", "/favicon.ico"])(
    "%s пропускается",
    (path) => {
      expect(re.test(path)).toBe(false);
    },
  );
});
