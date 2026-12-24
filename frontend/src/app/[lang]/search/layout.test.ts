import { describe, expect, it } from "vitest";

import { dynamic, metadata } from "./layout";

describe("the search layout", () => {
  it("stays closed to search engines, filters or not", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(dynamic).toBe("force-dynamic");
  });
});
