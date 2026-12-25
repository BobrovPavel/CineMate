import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function loadApi(apiUrl?: string) {
  vi.resetModules();
  if (apiUrl === undefined) vi.stubEnv("NEXT_PUBLIC_API_URL", "");
  else vi.stubEnv("NEXT_PUBLIC_API_URL", apiUrl);
  if (apiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
  return import("./api");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("apiFetch", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("возвращает JSON при успехе", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ user_id: 7 }));
    const { apiFetch } = await loadApi("http://api.test");
    await expect(apiFetch("/api/session")).resolves.toEqual({ user_id: 7 });
  });

  it("шлёт credentials: include на базовый URL из NEXT_PUBLIC_API_URL", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    const { apiFetch } = await loadApi("http://api.test");
    await apiFetch("/api/profile");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://api.test/api/profile");
    expect(init.credentials).toBe("include");
  });

  it("по умолчанию ходит на тот же origin", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    const { apiFetch } = await loadApi();
    await apiFetch("/api/health");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/health");
  });

  it("ставит Content-Type для запроса с телом", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    const { apiFetch } = await loadApi("http://api.test");
    await apiFetch("/api/ratings", { method: "POST", body: "{}" });
    const headers = fetchMock.mock.calls[0][1].headers as Headers;
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("не-2xx превращается в ApiError со статусом", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: "no" }, 401));
    const { apiFetch, ApiError } = await loadApi("http://api.test");
    const error = await apiFetch("/api/profile").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).status).toBe(401);
  });

  it("сетевая ошибка пробрасывается как есть", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const { apiFetch } = await loadApi("http://api.test");
    await expect(apiFetch("/api/profile")).rejects.toThrow("Failed to fetch");
  });
});

describe("fetchRecommendations", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sends the filters with every page and the signal of the request", async () => {
    const { fetchRecommendations } = await loadApi("");
    const controller = new AbortController();
    await fetchRecommendations(
      20,
      { sessionId: "s1", offset: 20 },
      { genre: 35, maxRuntime: 120 },
      controller.signal,
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/recommendations?limit=20&session_id=s1&offset=20&genre=35&max_runtime=120");
    expect(init.signal).toBe(controller.signal);
  });

  it("sends nothing extra without filters", async () => {
    const { fetchRecommendations } = await loadApi("");
    await fetchRecommendations();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/recommendations?limit=20");
  });
});
