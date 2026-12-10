/** Brand mark: two overlapping circles, the overlap filled with the accent. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      className="shrink-0"
    >
      <defs>
        <clipPath id="cinemate-logo-clip">
          <circle cx="9" cy="12" r="7" />
        </clipPath>
      </defs>
      <circle cx="15" cy="12" r="7" className="fill-accent" clipPath="url(#cinemate-logo-clip)" />
      <circle cx="9" cy="12" r="7" className="stroke-ink" strokeWidth="2" />
      <circle cx="15" cy="12" r="7" className="stroke-ink" strokeWidth="2" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark />
      <span className="font-display text-title font-semibold text-ink">CineMate</span>
    </span>
  );
}
