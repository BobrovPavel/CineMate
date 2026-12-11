import { describe, expect, it } from "vitest";

import { pickAllExplanations, pickExplanation } from "./explanationPriority";

describe("pickExplanation", () => {
  it("prefers next part over everything", () => {
    expect(pickExplanation({ taste: "a", collaborative: "b", twin: "c", nextPart: "d" })).toEqual({
      kind: "nextPart",
      value: "d",
    });
  });

  it("goes twin → collaborative → taste", () => {
    expect(pickExplanation({ taste: "a", collaborative: "b", twin: "c" })?.kind).toBe("twin");
    expect(pickExplanation({ taste: "a", collaborative: "b" })?.kind).toBe("collaborative");
    expect(pickExplanation({ taste: "a" })?.kind).toBe("taste");
  });

  it("skips missing and empty values", () => {
    expect(pickExplanation({ nextPart: null, twin: undefined, collaborative: "", taste: "a" }))
      .toEqual({ kind: "taste", value: "a" });
  });

  it("keeps zero as a real value", () => {
    expect(pickExplanation({ collaborative: 0 })).toEqual({ kind: "collaborative", value: 0 });
  });

  it("returns null when nothing is present", () => {
    expect(pickExplanation({})).toBeNull();
  });
});

describe("pickAllExplanations", () => {
  it("returns every present kind in the priority order", () => {
    expect(
      pickAllExplanations({ taste: "a", collaborative: "b", twin: null, nextPart: "d" }),
    ).toEqual([
      { kind: "nextPart", value: "d" },
      { kind: "collaborative", value: "b" },
      { kind: "taste", value: "a" },
    ]);
  });

  it("is empty when nothing is present", () => {
    expect(pickAllExplanations({ twin: undefined, taste: "" })).toEqual([]);
  });
});
