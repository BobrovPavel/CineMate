import { describe, expect, it } from "vitest";

import UnknownPage from "./[...rest]/page";

describe("unknown address", () => {
  it("answers with the framework 404", () => {
    let error: unknown;
    try {
      UnknownPage();
    } catch (e) {
      error = e;
    }
    expect((error as { digest?: string }).digest).toMatch(/404|NEXT_NOT_FOUND/);
  });
});
