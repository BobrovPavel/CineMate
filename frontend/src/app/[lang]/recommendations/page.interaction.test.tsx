// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

import { TOAST_DURATION_MS } from "@/components/ui/Toast";
import { ACTIVE_MS, COLLAPSE_MS } from "@/lib/feedCard";
import { LocaleProvider } from "@/lib/LocaleProvider";

import RecommendationsPage from "./page";

/** From the press to the moment the card is gone: the lit button, then the collapse. */
const LEAVE_MS = ACTIVE_MS + COLLAPSE_MS;

/** Every button of a card and the request it ends with (without the last argument, keepalive). */
const ACTIONS = [
  { name: "Like", lit: true, request: api.postReactionRating, args: [2, 1, "s1"] },
  { name: "Dislike", lit: true, request: api.postReactionRating, args: [2, -1, "s1"] },
  { name: "Watched", lit: true, request: api.postReactionSeen, args: [2, "watched", "s1"] },
  { name: "Hide", lit: false, request: api.postReactionSeen, args: [2, "not_interested", "s1"] },
  { name: "Watchlist: Movie 2", lit: true, request: api.postWatchlist, args: [2, "s1"] },
];

async function open() {
  const view = render(
    <LocaleProvider lang="en">
      <RecommendationsPage />
    </LocaleProvider>,
  );
  await screen.findAllByRole("button", { name: "Like" });
  return view;
}

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** The ids of the cards on the page, in order. */
const cards = () =>
  [...document.querySelectorAll("li[data-anchor-id]")].map((li) =>
    Number(li.getAttribute("data-anchor-id")),
  );

function button(id: number, name: string): HTMLElement {
  const card = document.querySelector<HTMLElement>(`li[data-anchor-id="${id}"]`);
  return within(card!).getByRole("button", { name });
}

const press = (id: number, name: string) => fireEvent.click(button(id, name));
const toastButton = (name: string) => screen.queryByRole("button", { name });
const requests = () => Object.values(api).reduce((n, call) => n + call.mock.calls.length, 0);

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  // jsdom has no `matchMedia`: motion is allowed.
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("reactions in the feed (DESIGN.md 18.3)", () => {
  it.each(ACTIONS)(
    "$name: the card leaves, Undo is offered, one request goes when the toast closes",
    async ({ name, lit, request, args }) => {
      await open();
      press(2, name);
      expect(cards()).toEqual([1, 2, 3]);
      if (lit) expect(button(2, name).getAttribute("aria-pressed")).toBe("true");
      await wait(LEAVE_MS);
      expect(cards()).toEqual([1, 3]);
      expect(toastButton("Undo")).not.toBeNull();
      expect(requests()).toBe(0);
      await wait(TOAST_DURATION_MS);
      expect(toastButton("Undo")).toBeNull();
      expect(request).toHaveBeenCalledWith(...args, false);
      expect(requests()).toBe(1);
    },
  );

  it.each(ACTIONS)(
    "$name: Undo puts the card back in its place, sends nothing and leaves the buttons free",
    async ({ name }) => {
      await open();
      press(2, name);
      await wait(LEAVE_MS);
      fireEvent.click(toastButton("Undo")!);
      expect(cards()).toEqual([1, 2, 3]);
      for (const action of ACTIONS.filter((a) => a.lit)) {
        expect(button(2, action.name).getAttribute("aria-pressed")).toBe("false");
      }
      await wait(TOAST_DURATION_MS + LEAVE_MS);
      expect(requests()).toBe(0);
      press(2, "Dislike");
      await wait(LEAVE_MS + TOAST_DURATION_MS);
      expect(cards()).toEqual([1, 3]);
      expect(api.postReactionRating).toHaveBeenCalledWith(2, -1, "s1", false);
      expect(requests()).toBe(1);
    },
  );

  it("Undo pressed while the card is still collapsing keeps it", async () => {
    await open();
    press(2, "Like");
    await wait(ACTIVE_MS);
    fireEvent.click(toastButton("Undo")!);
    await wait(LEAVE_MS + TOAST_DURATION_MS);
    expect(cards()).toEqual([1, 2, 3]);
    expect(requests()).toBe(0);
  });

  it("the next reaction sends the previous one and offers its own Undo", async () => {
    await open();
    press(1, "Like");
    await wait(LEAVE_MS);
    press(3, "Hide");
    await wait(LEAVE_MS);
    expect(cards()).toEqual([2]);
    expect(api.postReactionRating).toHaveBeenCalledWith(1, 1, "s1", false);
    expect(requests()).toBe(1);
    fireEvent.click(toastButton("Undo")!);
    expect(cards()).toEqual([2, 3]);
    await wait(TOAST_DURATION_MS);
    expect(requests()).toBe(1);
  });

  it.each([
    ["the toast is open", LEAVE_MS],
    ["the button is still lit", 0],
  ])("leaving the page while %s sends the reaction once", async (_, pause) => {
    const view = await open();
    press(1, "Like");
    await wait(pause);
    view.unmount();
    expect(api.postReactionRating).toHaveBeenCalledWith(1, 1, "s1", true);
    await wait(LEAVE_MS + TOAST_DURATION_MS);
    expect(requests()).toBe(1);
  });

  it("Back opens the same feed without the card", async () => {
    const view = await open();
    press(1, "Like");
    await wait(LEAVE_MS);
    view.unmount();
    await open();
    expect(cards()).toEqual([2, 3]);
  });

  it("a failed request offers Retry, which sends it again", async () => {
    api.postReactionRating.mockRejectedValueOnce(new Error("down"));
    await open();
    press(1, "Like");
    await wait(LEAVE_MS + TOAST_DURATION_MS);
    expect(requests()).toBe(1);
    fireEvent.click(toastButton("Retry")!);
    await wait(0);
    expect(requests()).toBe(2);
    expect(cards()).toEqual([2, 3]);
  });
});
