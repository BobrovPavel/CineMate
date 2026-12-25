import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// No DOM in the test environment: the expanded state is forced through useState.
const forced = vi.hoisted(() => ({ expanded: null as boolean | null }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: ((init: unknown) =>
      forced.expanded === null ? actual.useState(init) : [forced.expanded, () => {}]) as never,
  };
});

import { SimilarGrid } from "./SimilarGrid";

const items = Array.from({ length: 10 }, (_, i) => ({ id: i, node: <a href={`/m/${i}`}>m{i}</a> }));
const hidden = (html: string) => (html.match(/<li class="hidden">/g) ?? []).length;

describe("SimilarGrid", () => {
  it("keeps every link in the HTML and hides those after the eighth until opened", () => {
    forced.expanded = null;
    const html = renderToStaticMarkup(<SimilarGrid items={items} />);
    for (let i = 0; i < 10; i++) expect(html).toContain(`href="/m/${i}"`);
    expect(hidden(html)).toBe(2);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("<button");
  });

  it("shows everything when expanded", () => {
    forced.expanded = true;
    const html = renderToStaticMarkup(<SimilarGrid items={items} />);
    forced.expanded = null;
    expect(hidden(html)).toBe(0);
    expect(html).toContain('aria-expanded="true"');
  });

  it("has no button when everything fits", () => {
    forced.expanded = null;
    expect(renderToStaticMarkup(<SimilarGrid items={items.slice(0, 8)} />)).not.toContain(
      "<button",
    );
  });
});
