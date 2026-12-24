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

/** The middleware never rewrites: English addresses are rewritten by next.config.ts, because a
 *  page rewritten here is not cached. */
const rewritten = (response: Response) => response.headers.get("x-middleware-rewrite");
const location = (response: Response) => response.headers.get("location");

describe("корень /", () => {
  it("нет ни cookie, ни сессии → 200 (без rewrite: его делает next.config), API не трогаем", async () => {
    const response = await middleware(req("/"));
    expect(response.status).toBe(200);
    expect(rewritten(response)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cinemate_lang=en → остаёмся на /, API не трогаем даже при сессии", async () => {
    const response = await middleware(req("/", { cinemate_lang: "en", cinemate_session: "t" }));
    expect(response.status).toBe(200);
    expect(rewritten(response)).toBeNull();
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
    expect(rewritten(response)).toBeNull();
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
  it.each(["/ru", "/ru/", "/ru/recommendations", "/ru/movies/abc"])("%s", async (path) => {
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
      const response = await middleware(req("/movies/abc", cookies));
      expect(response.status).toBe(200);
      expect(rewritten(response)).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("не переписываются в middleware (иначе страницу нельзя кешировать)", async () => {
    const response = await middleware(req("/profile?list=want"));
    expect(rewritten(response)).toBeNull();
  });
});

describe("адрес страницы фильма: /movies/<id>-<slug>", () => {
  const names = (id: number) =>
    Response.json({ id, public: true, title: "Interstellar", original_title: null });

  it("/movies/<id> без slug → 301 на адрес со slug, язык и запрос сохраняются", async () => {
    fetchMock.mockResolvedValue(names(101));
    const en = await middleware(req("/movies/101?utm_source=x"));
    expect(en.status).toBe(301);
    expect(location(en)).toBe("http://site.test/movies/101-interstellar?utm_source=x");
    const ru = await middleware(req("/ru/movies/101"));
    expect(ru.status).toBe(301);
    expect(location(ru)).toBe("http://site.test/ru/movies/101-interstellar");
  });

  it("неверный slug → 301 на правильный", async () => {
    fetchMock.mockResolvedValue(names(102));
    const response = await middleware(req("/movies/102-wrong"));
    expect(response.status).toBe(301);
    expect(location(response)).toBe("http://site.test/movies/102-interstellar");
  });

  it("верный адрес проходит как есть, без запроса пула", async () => {
    fetchMock.mockResolvedValue(names(103));
    const response = await middleware(req("/ru/movies/103-interstellar", { cinemate_session: "t" }));
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://api.test/api/public/movies/103/names");
  });

  it("неизвестный фильм и сбой API не переадресуются (страница ответит 404)", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    expect((await middleware(req("/movies/104"))).status).toBe(200);
    fetchMock.mockRejectedValue(new Error("down"));
    expect((await middleware(req("/movies/105"))).status).toBe(200);
  });
});

describe("адрес страницы персоны: /people/<id>-<slug>", () => {
  const person = (id: number) => Response.json({ id, name: "Tom Hanks", public: true });

  it("/people/<id> и неверное имя → 301 на адрес с английским именем, язык и запрос сохраняются", async () => {
    fetchMock.mockResolvedValue(person(201));
    const en = await middleware(req("/people/201?page=2"));
    expect(en.status).toBe(301);
    expect(location(en)).toBe("http://site.test/people/201-tom-hanks?page=2");
    const ru = await middleware(req("/ru/people/201-wrong"));
    expect(ru.status).toBe(301);
    expect(location(ru)).toBe("http://site.test/ru/people/201-tom-hanks");
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://api.test/api/public/people/201?lang=en");
  });

  it("верный адрес проходит как есть; неизвестный id и сбой API не переадресуются", async () => {
    fetchMock.mockResolvedValue(person(202));
    expect((await middleware(req("/people/202-tom-hanks"))).status).toBe(200);
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    expect((await middleware(req("/people/203"))).status).toBe(200);
    fetchMock.mockRejectedValue(new Error("down"));
    expect((await middleware(req("/people/204"))).status).toBe(200);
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
