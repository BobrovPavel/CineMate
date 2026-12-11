"use client";

import { useEffect, useState } from "react";

import { ApiError, fetchMe } from "./api";

let pending: Promise<number> | null = null;

/** Number of ratings of this visitor's session; 0 without a session. One request per page load. */
function loadRatedCount(): Promise<number> {
  pending ??= fetchMe().then(
    (me) => me.rated_count,
    (error: unknown) => {
      if (!(error instanceof ApiError)) pending = null; // a network error may be retried
      return 0;
    },
  );
  return pending;
}

/** `null` until known; then the number of ratings (0 for a new visitor). */
export function useRatedCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void loadRatedCount().then((value) => {
      if (alive) setCount(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return count;
}

/** Test hook: forget the cached request. */
export function resetRatedCount(): void {
  pending = null;
}
