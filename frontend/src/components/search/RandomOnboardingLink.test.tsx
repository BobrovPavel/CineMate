// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LocaleProvider } from "@/lib/LocaleProvider";

import { RandomOnboardingLink } from "./RandomOnboardingLink";

afterEach(() => {
  cleanup();
  delete (window as unknown as { umami?: unknown }).umami;
});

describe("RandomOnboardingLink", () => {
  it("leads to onboarding of the page language and counts the move as a goal", () => {
    const track = vi.fn();
    (window as unknown as { umami: unknown }).umami = { track };
    render(
      <LocaleProvider lang="ru">
        <RandomOnboardingLink>Подобрать</RandomOnboardingLink>
      </LocaleProvider>,
    );
    const link = screen.getByRole("link", { name: "Подобрать" });
    expect(link.getAttribute("href")).toBe("/ru/onboarding");
    fireEvent.click(link);
    expect(track).toHaveBeenCalledWith("random_onboarding", { page: "random", lang: "ru" });
  });
});
