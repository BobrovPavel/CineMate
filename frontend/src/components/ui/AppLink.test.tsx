import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const seen: Record<string, unknown>[] = [];
vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => {
    seen.push(props);
    return <a href={String(props.href)}>{props.children as never}</a>;
  },
}));

import { AppLink } from "./AppLink";

describe("AppLink", () => {
  it("turns prefetching off by default and keeps a plain <a href>", () => {
    seen.length = 0;
    const html = renderToStaticMarkup(<AppLink href="/movies/1-x">x</AppLink>);
    expect(html).toBe('<a href="/movies/1-x">x</a>');
    expect(seen[0].prefetch).toBe(false);
  });

  it("stays off before any hover even with prefetchOnHover", () => {
    seen.length = 0;
    renderToStaticMarkup(
      <AppLink href="/movies/1-x" prefetchOnHover>
        x
      </AppLink>,
    );
    expect(seen[0].prefetch).toBe(false);
  });
});
