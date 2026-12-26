"use client";

import { useNewYear } from "@/components/NewYearProvider";
import { hatStyle } from "@/lib/newyear";

/* Brand SVGs come from docs/brand/svg as is (copies in public/). Both theme versions are in the
 * markup and the right one is shown by CSS on [data-theme] (see .logo-* in globals.css), so a
 * theme switch changes the logo at once and there is no flash on load. Both are `lazy`: a hidden
 * (`display: none`) lazy image is not downloaded, so only the shown logo is loaded and preloaded. */

/** The mark alone (two gradient circles with a play button), for places without the wordmark. */
export function LogoMark({ height = 28, className = "" }: { height?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/logo.svg"
      alt=""
      aria-hidden="true"
      height={height}
      width={Math.round((height * 220) / 140)}
      className={`shrink-0 ${className}`}
      style={{ height }}
    />
  );
}

/** Full logo for the header: mark + "Cine" + accent "Mate". The accessible name comes from
 *  the surrounding link (aria-label); the pictures are decorative. */
export function Logo({ height = 30 }: { height?: number }) {
  const width = Math.round((height * 870) / 180);
  const common = {
    alt: "",
    "aria-hidden": true as const,
    height,
    width,
    style: { height },
  };
  // Same switch as the rest of the new-year look: the period, NEXT_PUBLIC_NEWYEAR and the header button.
  const { enabled } = useNewYear();
  return (
    <span className="relative inline-flex shrink-0 items-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/cinemate-logo-dark.svg" className="logo-dark" loading="lazy" {...common} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/cinemate-logo-light.svg" className="logo-light" loading="lazy" {...common} />
      {enabled && (
        // Decorative, laid over the logo (no layout shift) and never takes clicks.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/brand/santa-hat.svg"
          alt=""
          aria-hidden="true"
          data-testid="santa-hat"
          className="pointer-events-none absolute"
          style={hatStyle(height)}
        />
      )}
    </span>
  );
}
