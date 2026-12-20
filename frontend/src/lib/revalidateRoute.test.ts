import { afterEach, describe, expect, it, vi } from "vitest";

const { revalidatePath } = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath }));

import { POST } from "../app/api/revalidate/route";

afterEach(() => {
  vi.unstubAllEnvs();
  revalidatePath.mockClear();
});

const call = (token: string | null, body?: unknown) =>
  POST(
    new Request("http://x/api/revalidate", {
      method: "POST",
      headers: token ? { "x-revalidate-token": token } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

describe("POST /api/revalidate", () => {
  it("is closed without a configured token", async () => {
    expect((await call("anything")).status).toBe(403);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects a wrong token", async () => {
    vi.stubEnv("REVALIDATE_TOKEN", "secret-token");
    expect((await call("wrong")).status).toBe(403);
    expect((await call(null)).status).toBe(403);
  });

  it("rebuilds the movie and the home page in both languages", async () => {
    vi.stubEnv("REVALIDATE_TOKEN", "secret-token");
    const response = await call("secret-token", { movie_id: 7 });
    expect(response.status).toBe(200);
    expect(revalidatePath.mock.calls.map((c) => c[0]).sort()).toEqual(
      ["/en", "/en/movies/7", "/ru", "/ru/movies/7"].sort(),
    );
  });
});
