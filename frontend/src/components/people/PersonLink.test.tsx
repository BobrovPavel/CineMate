import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => (
    <a href={String(props.href)} className={String(props.className ?? "")}>
      {props.children as never}
    </a>
  ),
}));

import { PersonAvatar, PersonLink, PersonLinks, personHref } from "./PersonLink";

const hanks = { id: 31, name: "Tom Hanks", profile_path: "/abc.jpg" };

describe("person links", () => {
  it("point straight to the final address of the language version", () => {
    expect(personHref(hanks, "en")).toBe("/people/31-tom-hanks");
    expect(personHref(hanks, "ru")).toBe("/ru/people/31-tom-hanks");
    expect(renderToStaticMarkup(<PersonLink person={hanks} lang="ru" />)).toContain(
      'href="/ru/people/31-tom-hanks"',
    );
  });

  it("a name without Latin letters links by id", () => {
    expect(personHref({ id: 5, name: "宮崎" }, "en")).toBe("/people/5");
  });

  it("lists names with commas", () => {
    const html = renderToStaticMarkup(
      <PersonLinks people={[hanks, { id: 2, name: "Meg Ryan" }]} lang="en" />,
    );
    expect(html).toContain("/people/2-meg-ryan");
    expect(html).toContain(", ");
  });

  it("the photo comes through our domain, not image.tmdb.org", () => {
    const html = renderToStaticMarkup(<PersonAvatar person={hanks} />);
    expect(html).toContain('src="/tmdb/t/p/w185/abc.jpg"');
    expect(html).not.toContain("image.tmdb.org");
  });

  it("a person without a photo gets initials", () => {
    const html = renderToStaticMarkup(<PersonAvatar person={{ id: 2, name: "Meg Ryan" }} />);
    expect(html).not.toContain("<img");
    expect(html).toContain("MR");
  });
});
