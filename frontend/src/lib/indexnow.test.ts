import { describe, expect, it, vi } from "vitest";

import { movieIndexNowUrls, pingIndexNow } from "./indexnow";

describe("IndexNow for a movie", () => {
  it("both language versions of the canonical address", () => {
    expect(movieIndexNowUrls("https://site.test", 7, { title: "Interstellar" })).toEqual(
      expect.arrayContaining([
        "https://site.test/movies/7-interstellar",
        "https://site.test/ru/movies/7-interstellar",
      ]),
    );
  });

  it("posts host, key, key file and urls; never throws", async () => {
    const send = vi.fn().mockResolvedValue(new Response("", { status: 200 }));
    expect(await pingIndexNow(["https://site.test/a"], "abcdefgh1234", "https://site.test", send)).toBe(
      true,
    );
    const [, init] = send.mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({
      host: "site.test",
      key: "abcdefgh1234",
      keyLocation: "https://site.test/indexnow/abcdefgh1234.txt",
      urlList: ["https://site.test/a"],
    });
    const failing = vi.fn().mockRejectedValue(new Error("down"));
    expect(await pingIndexNow(["https://site.test/a"], "abcdefgh1234", "https://site.test", failing)).toBe(
      false,
    );
    expect(await pingIndexNow([], "abcdefgh1234", "https://site.test", send)).toBe(false);
  });
});
