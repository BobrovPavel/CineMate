import { describe, expect, it } from "vitest";

import { qrDataUrl } from "./qr";

describe("qrDataUrl", () => {
  it("makes a PNG data URL", async () => {
    const url = await qrDataUrl("https://cinemate.example/login/abc");
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
  });
});
