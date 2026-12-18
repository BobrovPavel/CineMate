"use client";

import type { CSSProperties } from "react";

import { useNewYear } from "@/components/NewYearProvider";
import { makeFlakes } from "@/lib/newyear";

const FLAKES = makeFlakes();

/** Falling snow over the page. Only `transform` is animated (CSS); the layer never takes events. */
export function SnowLayer() {
  const { enabled } = useNewYear();
  if (!enabled) return null;
  return (
    <div aria-hidden="true" data-testid="snow-layer" className="ny-snow">
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="ny-flake"
          style={
            {
              left: `${f.left.toFixed(2)}%`,
              fontSize: `${f.size.toFixed(1)}px`,
              animationDuration: `${f.duration.toFixed(2)}s`,
              animationDelay: `${f.delay.toFixed(2)}s`,
              "--ny-drift": `${f.drift.toFixed(0)}px`,
            } as CSSProperties
          }
        >
          {f.glyph}
        </span>
      ))}
    </div>
  );
}
