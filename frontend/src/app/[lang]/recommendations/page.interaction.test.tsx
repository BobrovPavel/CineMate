// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const api = vi.hoisted(() => ({
  postReactionRating: vi.fn(async () => ({})),
  postReactionSeen: vi.fn(async () => ({})),
  postWatchlist: vi.fn(async () => ({})),
  deleteWatchlist: vi.fn(async () => ({})),
  deleteSeen: vi.fn(async () => ({})),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  const item = (id: number) => ({
    movie: {
      id,
      title: `Movie ${id}`,
      title_ru: null,
      year: 2020,
      poster_path: null,
      genres: [],
      runtime: 100,
    },
    score: 1,
    liked_by: 0,
    because_of: [],
    because_taste: null,
    twin: null,
    collection: null,
    ratings: [],
    type: "movie",
  });
  return {
    ...actual,
    ...api,
    fetchMe: async () => ({ rated_count: 0, saved: true }),
    fetchRecommendations: async () => ({
      strategy: "fallback",
      session_id: "s1",
      items: [1, 2, 3].map(item),
      next_offset: 3,
      has_more: false,
    }),
  };
});

import { LocaleProvider } from "@/lib/LocaleProvider";

import RecommendationsPage from "./page";

async function open() {
  const view = render(
    <LocaleProvider lang="en">
      <RecommendationsPage />
    </LocaleProvider>,
  );
  await screen.findAllByText("Movie 1");
  return view;
}

/** The button of the first card: the strip has "Like", "Dislike", "Watched", "Hide". */
function press(name: string, card = 0) {
  fireEvent.click(screen.getAllByRole("button", { name })[card]);
}

const undo = () => screen.queryByRole("button", { name: "Undo" });

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("reactions in the feed", () => {
  it("a like keeps the card, lights the button and offers Undo", async () => {
    await open();
    press("Like");
    expect(screen.getAllByText("Movie 1").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Like" })[0].getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(undo()).not.toBeNull();
    // the popup stays: no request has left yet
    expect(api.postReactionRating).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.postReactionRating).toHaveBeenCalledTimes(1);
  });

  it("Undo puts the card back as it was, with no request", async () => {
    await open();
    press("Like");
    fireEvent.click(undo()!);
    expect(screen.getAllByRole("button", { name: "Like" })[0].getAttribute("aria-pressed")).toBe(
      "false",
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.postReactionRating).not.toHaveBeenCalled();
  });

  it("a like and at once a dislike send only the dislike", async () => {
    await open();
    press("Like");
    press("Dislike");
    expect(screen.getAllByRole("button", { name: "Like" })[0].getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(screen.getAllByRole("button", { name: "Dislike" })[0].getAttribute("aria-pressed")).toBe(
      "true",
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.postReactionRating).toHaveBeenCalledTimes(1);
    expect(api.postReactionRating).toHaveBeenCalledWith(1, -1, "s1", false);
  });

  it("the bookmark pressed twice is taken off", async () => {
    await open();
    const bookmark = () => screen.getAllByRole("button", { name: /Movie 1/ }).find(
      (b) => b.getAttribute("aria-pressed") !== null,
    )!;
    fireEvent.click(bookmark());
    expect(bookmark().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(bookmark());
    expect(bookmark().getAttribute("aria-pressed")).toBe("false");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.postWatchlist).not.toHaveBeenCalled();
    expect(api.deleteWatchlist).not.toHaveBeenCalled();
  });

  it("Undo after a like and a dislike goes back to the start", async () => {
    await open();
    press("Like");
    press("Dislike");
    fireEvent.click(undo()!);
    for (const name of ["Like", "Dislike"]) {
      expect(screen.getAllByRole("button", { name })[0].getAttribute("aria-pressed")).toBe("false");
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.postReactionRating).not.toHaveBeenCalled();
  });

  it("a failed request rolls the card back", async () => {
    api.postReactionRating.mockRejectedValueOnce(new Error("down"));
    await open();
    press("Like");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(screen.getAllByRole("button", { name: "Like" })[0].getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("Back shows the same cards with the same reactions", async () => {
    const view = await open();
    press("Like");
    view.unmount();
    cleanup();
    await open();
    expect(screen.getAllByRole("button", { name: "Like" })[0].getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("an old saved feed without reactions still opens", async () => {
    window.sessionStorage.setItem(
      "cinemate.feed",
      JSON.stringify({
        savedAt: Date.now(),
        sessionId: "s1",
        items: [],
        offset: 0,
        hasMore: false,
        strategy: "fallback",
        scrollY: 0,
      }),
    );
    render(
      <LocaleProvider lang="en">
        <RecommendationsPage />
      </LocaleProvider>,
    );
    expect(await screen.findByText(/./, { selector: "h1" })).toBeTruthy();
  });

  it("Hide takes the card away at once and Undo brings it back to its place", async () => {
    await open();
    press("Hide", 1);
    expect(screen.queryAllByText("Movie 2")).toHaveLength(0);
    fireEvent.click(undo()!);
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    const at = (id: number) => links.findIndex((h) => h?.endsWith(`/movies/${id}`));
    expect(at(1)).toBeGreaterThanOrEqual(0);
    expect(at(2)).toBeGreaterThan(at(1));
    expect(at(2)).toBeLessThan(at(3));
    expect(api.postReactionSeen).not.toHaveBeenCalled();
  });

  it("leaving the page sends the reaction", async () => {
    const view = await open();
    press("Like");
    view.unmount();
    expect(api.postReactionRating).toHaveBeenCalledWith(1, 1, "s1", true);
  });
});
