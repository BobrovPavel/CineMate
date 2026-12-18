"use client";

import type { CSSProperties } from "react";

import { useNewYear } from "@/components/NewYearProvider";

const BULBS = 24;
const SWAGS = 4;
const PER_SWAG = BULBS / SWAGS;
const SAG = 14;

/** Bulb position on a swag of the wire: x in percent of the width, y in px below the top. */
function place(i: number): { x: number; y: number } {
  const swag = Math.floor(i / PER_SWAG);
  const t = ((i % PER_SWAG) + 0.5) / PER_SWAG;
  return { x: ((swag + t) / SWAGS) * 100, y: 2 + 2 * SAG * t * (1 - t) };
}

function wirePath(): string {
  const w = 100 / SWAGS;
  let d = "M0 2";
  for (let s = 0; s < SWAGS; s++) {
    d += ` Q${(s + 0.5) * w} ${2 + SAG} ${(s + 1) * w} 2`;
  }
  return d;
}

/** A string of lights under the header: decorative, never takes events, twinkles by CSS. */
export function Garland() {
  const { enabled } = useNewYear();
  if (!enabled) return null;
  return (
    <div aria-hidden="true" data-testid="garland" className="ny-garland">
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="ny-wire">
        <path d={wirePath()} fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
      {Array.from({ length: BULBS }, (_, i) => {
        const { x, y } = place(i);
        return (
          <span
            key={i}
            className="ny-bulb"
            data-c={i % 4}
            style={
              {
                left: `${x.toFixed(2)}%`,
                top: `${y.toFixed(1)}px`,
                animationDelay: `${((i * 0.37) % 2.4).toFixed(2)}s`,
              } as CSSProperties
            }
          />
        );
      })}
    </div>
  );
}
