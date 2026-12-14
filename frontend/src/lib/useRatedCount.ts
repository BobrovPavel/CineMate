"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { fetchMe, type Me } from "./api";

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
  return useMe()?.rated_count ?? null;
}

/** The current person (`null` until known or when it cannot be read); re-read on navigation. */
export function useMe(): Me | null {
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((value) => {
        if (alive) setMe(value);
      })
      .catch(() => {
        if (alive) setMe({ user_id: 0, pool: "ru", rated_count: 0 });
      });
    return () => {
      alive = false;
    };
  }, [pathname]);
  return me;
}
