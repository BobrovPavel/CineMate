"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { fetchMe } from "./api";

/** Number of ratings of a session (0 for a new visitor or when it cannot be read). */
export async function loadRatedCount(): Promise<number> {
  try {
    return (await fetchMe()).rated_count;
  } catch {
    return 0;
  }
}

/** A visitor with ratings is returning: home leads to the feed and the navigation is shown. */
export function isReturning(count: number | null): boolean {
  return (count ?? 0) > 0;
}

/** `null` until known; then the number of ratings. Re-read on every client-side navigation,
 *  because the visitor may have rated movies since the last page. */
export function useRatedCount(): number | null {
  const pathname = usePathname();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void loadRatedCount().then((value) => {
      if (alive) setCount(value);
    });
    return () => {
      alive = false;
    };
  }, [pathname]);
  return count;
}
