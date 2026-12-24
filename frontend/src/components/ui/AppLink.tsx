"use client";

// The only place allowed to import next/link (see eslint.config.mjs). Production Next.js
// prefetches every <Link> that scrolls into view, which fires hundreds of requests on a
// long catalogue page. Here prefetching is off by default; movie links opt in with
// `prefetchOnHover`, which prefetches after the mouse rests on the link.
// eslint-disable-next-line no-restricted-imports
import Link from "next/link";
import { type ComponentProps, useEffect, useMemo, useState } from "react";

import { createHoverPrefetch } from "@/lib/hoverPrefetch";

type AppLinkProps = Omit<ComponentProps<typeof Link>, "prefetch"> & {
  /** Prefetch the target once the mouse has rested on the link (never on touch). */
  prefetchOnHover?: boolean;
};

export function AppLink({
  prefetchOnHover = false,
  onPointerEnter,
  onPointerLeave,
  ...props
}: AppLinkProps) {
  const [armed, setArmed] = useState(false);
  const hover = useMemo(() => createHoverPrefetch(() => setArmed(true)), []);
  useEffect(() => hover.cancel, [hover]);

  return (
    <Link
      {...props}
      prefetch={armed ? true : false}
      onPointerEnter={(e) => {
        onPointerEnter?.(e);
        if (prefetchOnHover && e.pointerType === "mouse") hover.enter();
      }}
      onPointerLeave={(e) => {
        onPointerLeave?.(e);
        hover.leave();
      }}
    />
  );
}
