import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SectionSwitch } from "./SectionSwitch";

describe("SectionSwitch", () => {
  it("links both sections with the given addresses and marks the current one", () => {
    const html = renderToStaticMarkup(
      <SectionSwitch
        current="tv"
        movies="/ru/movies/genre/mystery/2023?sort=new"
        series="/ru/series/genre/mystery/2023?sort=new"
        lang="ru"
      />,
    );
    expect(html).toContain('href="/ru/movies/genre/mystery/2023?sort=new"');
    expect(html).toContain('href="/ru/series/genre/mystery/2023?sort=new"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*>Сериалы</);
  });
});
