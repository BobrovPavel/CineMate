export type ExplanationKind = "nextPart" | "twin" | "collaborative" | "taste";

/** DESIGN.md section 18.5: one explanation per card, in this order. */
export const EXPLANATION_PRIORITY: readonly ExplanationKind[] = [
  "nextPart",
  "twin",
  "collaborative",
  "taste",
];

/**
 * The single explanation to show on a card: the first kind from the priority list that is
 * present (`null`/`undefined`/empty values are skipped), or `null` when there is none.
 */
export function pickExplanation<T>(
  candidates: Partial<Record<ExplanationKind, T | null | undefined>>,
): { kind: ExplanationKind; value: T } | null {
  for (const kind of EXPLANATION_PRIORITY) {
    const value = candidates[kind];
    if (value !== null && value !== undefined && value !== ("" as unknown)) {
      return { kind, value };
    }
  }
  return null;
}

/**
 * All explanations that are present, in the priority order (the movie page shows every one;
 * a card shows only the first).
 */
export function pickAllExplanations<T>(
  candidates: Partial<Record<ExplanationKind, T | null | undefined>>,
): { kind: ExplanationKind; value: T }[] {
  const result: { kind: ExplanationKind; value: T }[] = [];
  for (const kind of EXPLANATION_PRIORITY) {
    const value = candidates[kind];
    if (value !== null && value !== undefined && value !== ("" as unknown)) {
      result.push({ kind, value });
    }
  }
  return result;
}
