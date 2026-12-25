import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The feed reads the address, so Next streams it: at first `useSearchParams` only suspends.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {} }),
  useSearchParams: () => {
    throw new Promise(() => {});
  },
}));

import { LocaleProvider } from "@/lib/LocaleProvider";

import RecommendationsPage from "./page";

describe("the feed page before the address is read", () => {
  it.each([
    ["en", "For you"],
    ["ru", "Для вас"],
  ] as const)("already holds the heading, the row of chips and the cards (%s)", (lang, title) => {
    const html = renderToStaticMarkup(
      <LocaleProvider lang={lang}>
        <RecommendationsPage />
      </LocaleProvider>,
    );
    // Without them the footer is painted at the top and then pushed down.
    expect(html).toContain(`>${title}</h1>`);
    expect(html).toContain('role="group"');
    expect(html).toContain("animate-shimmer");
  });
});
