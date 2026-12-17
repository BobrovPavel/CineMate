import { Poster } from "@/components/ui/Poster";
import { cx } from "@/lib/cx";
import { splitColumns, type ShowcasePoster } from "@/lib/showcase";

const MOBILE_COLUMNS = 3;
const DESKTOP_COLUMNS = 6;
/** Each column repeats its posters so that one block is taller than any screen. */
const REPEAT = 2;

function Column({ items, index }: { items: ShowcasePoster[]; index: number }) {
  const block = Array.from({ length: REPEAT }, () => items).flat();
  return (
    <div
      className="animate-wall flex min-w-0 flex-1 flex-col"
      // Neighbouring columns start at different offsets so the wall does not look like a table.
      style={{ animationDelay: `${-(index % 3) * 9}s` }}
    >
      {[0, 1].map((copy) => (
        <div
          key={copy}
          aria-hidden="true"
          className="flex flex-col gap-3 pb-3"
          data-copy={copy}
        >
          {block.map((poster, position) => (
            <Poster
              key={`${poster.movie_id}-${position}`}
              path={poster.poster_path}
              title=""
              width={160}
              decorative
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function Columns({
  posters,
  count,
  className,
}: {
  posters: ShowcasePoster[];
  count: number;
  className: string;
}) {
  return (
    <div className={cx("absolute inset-0 gap-3 px-3", className)}>
      {splitColumns(posters, count).map((items, index) => (
        <Column key={index} items={items} index={index} />
      ))}
    </div>
  );
}

/** Decorative background of the home hero: a slowly rising wall of popular posters. */
export function PosterWall({ posters }: { posters: ShowcasePoster[] }) {
  if (posters.length === 0) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden opacity-35 light:opacity-50"
    >
      <Columns
        posters={posters}
        count={MOBILE_COLUMNS}
        className="flex md:hidden"
      />
      <Columns
        posters={posters}
        count={DESKTOP_COLUMNS}
        className="hidden md:flex"
      />
    </div>
  );
}
