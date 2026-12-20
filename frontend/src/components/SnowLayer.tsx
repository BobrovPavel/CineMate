"use client";

import { usePathname } from "next/navigation";
import type { CSSProperties } from "react";

import { useNewYear } from "@/components/NewYearProvider";
import { splitLangPath } from "@/lib/langPath";
import { makeFlakes, snowLayerMode } from "@/lib/newyear";

const FLAKES = makeFlakes();

/** Falling snow: over the home page, behind the content elsewhere. Only `transform` is animated (CSS); the layer never takes events. */
export function SnowLayer() {
  const { enabled } = useNewYear();
  const mode = snowLayerMode(splitLangPath(usePathname()).path);
  if (!enabled) return null;
  return (
    <div aria-hidden="true" data-testid="snow-layer" className={mode === "back" ? "ny-snow ny-snow--back" : "ny-snow"}>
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
