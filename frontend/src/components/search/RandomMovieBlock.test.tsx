// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

const api = vi.hoisted(() => ({
  getRandom: vi.fn(),
  postWatchlist: vi.fn(async () => ({})),
  deleteWatchlist: vi.fn(async () => ({})),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

import { ToastProvider } from "@/components/ui/Toast";
import { LocaleProvider } from "@/lib/LocaleProvider";
import type { FeedOptions } from "@/lib/feedFilters";
import { RANDOM_KEY, type RandomMovie } from "@/lib/randomMovie";

import { RandomMovieBlock } from "./RandomMovieBlock";

const options: FeedOptions = {
  genres: [{ id: 35, name: "Comedy", name_ru: "комедия" }],
  types: ["movie", "tv"],
};

const movie = (id: number): RandomMovie => ({
  id,
  type: "movie",
  title: `Movie ${id}`,
  original_title: null,
  year: 2015,
  runtime: 125,
  genres: ["Drama", "Crime"],
  overview: `About ${id}`,
  poster_path: "/p.jpg",
  ratings: [
    {
      source: "imdb",
      label: "IMDb",
      value: 8.1,
      scale: "10",
      votes: 9000,
      url: null,
    },
  ],
});

const answer = (id: number) => ({ movie: movie(id), total: 10 });

function open(lang: "ru" | "en" = "en") {
  return render(
    <LocaleProvider lang={lang}>
      <ToastProvider>
        <RandomMovieBlock options={options} />
      </ToastProvider>
    </LocaleProvider>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  api.getRandom.mockReset();
  api.postWatchlist.mockClear();
  (window as unknown as { umami?: unknown }).umami = { track: vi.fn() };
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { umami?: unknown }).umami;
});

describe("RandomMovieBlock", () => {
  it("shows the heading, the hint and a card with what the issue lists", async () => {
    api.getRandom.mockResolvedValue(answer(1));
    open();
    expect(await screen.findByText("Movie 1")).toBeTruthy();
    expect(screen.getByText("Not sure what to watch?")).toBeTruthy();
    expect(screen.getByText("A random movie rated 7 and up")).toBeTruthy();
    expect(screen.getByText("About 1")).toBeTruthy();
    expect(screen.getByText("2015 · 2 h 5 min · Drama, Crime")).toBeTruthy();
    expect(screen.getByText("8.1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Another movie" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/movies/1");
    expect(screen.getByRole("button", { name: /Watchlist/ })).toBeTruthy();
  });

  it("is in Russian on the Russian page", async () => {
    api.getRandom.mockResolvedValue(answer(1));
    open("ru");
    expect(await screen.findByText("Не знаете, что посмотреть?")).toBeTruthy();
    expect(screen.getByText("Случайный фильм с рейтингом от 7")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Другой фильм" })).toBeTruthy();
  });

  it("keeps the old card and the focus on the button while the next movie is asked for", async () => {
    api.getRandom.mockResolvedValueOnce(answer(1));
    open();
    await screen.findByText("Movie 1");
    let resolve: (v: unknown) => void = () => {};
    api.getRandom.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const button = screen.getByRole("button", { name: "Another movie" });
    button.focus();
    fireEvent.click(button);
    expect(screen.getByText("Movie 1")).toBeTruthy();
    expect(document.activeElement).toBe(button);
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.getAttribute("aria-busy")).toBe("true");
    await act(async () => resolve(answer(2)));
    expect(await screen.findByText("Movie 2")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Another movie" }));
    expect(screen.getByText("Suggested: Movie 2").getAttribute("aria-live")).toBe("polite");
  });

  it("does not repeat: the shown movies go with the next request", async () => {
    api.getRandom.mockResolvedValueOnce(answer(1)).mockResolvedValueOnce(answer(2));
    open();
    await screen.findByText("Movie 1");
    fireEvent.click(screen.getByRole("button", { name: "Another movie" }));
    await screen.findByText("Movie 2");
    expect(api.getRandom.mock.calls[0][1]).toEqual([]);
    expect(api.getRandom.mock.calls[1][1]).toEqual([1]);
  });

  it("a chip asks at once for another movie with the chip, and counts the goal", async () => {
    api.getRandom.mockResolvedValueOnce(answer(1)).mockResolvedValueOnce(answer(2));
    open();
    await screen.findByText("Movie 1");
    fireEvent.click(screen.getByRole("button", { name: "Up to 2 hours" }));
    expect(await screen.findByText("Movie 2")).toBeTruthy();
    expect(api.getRandom.mock.calls[1][0]).toEqual({ maxRuntime: 120 });
    const track = (window as unknown as { umami: { track: ReturnType<typeof vi.fn> } }).umami.track;
    expect(track).toHaveBeenCalledWith("random_movie", { lang: "en", page: "search" });
    expect(track).toHaveBeenCalledTimes(1); // the first, automatic movie is not a use
  });

  it("says that nothing fits and resets the chips", async () => {
    api.getRandom.mockResolvedValueOnce(answer(1));
    open();
    await screen.findByText("Movie 1");
    api.getRandom.mockResolvedValueOnce({ movie: null, total: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Series" }));
    expect(await screen.findByText("Nothing found for these filters")).toBeTruthy();
    api.getRandom.mockResolvedValueOnce(answer(3));
    const resets = screen.getAllByRole("button", { name: "Reset" });
    fireEvent.click(resets[resets.length - 1]);
    expect(await screen.findByText("Movie 3")).toBeTruthy();
    expect(api.getRandom.mock.calls[2][0]).toEqual({});
  });

  it("brings the same movie back after a visit to its page", async () => {
    api.getRandom.mockResolvedValueOnce(answer(1));
    const first = open();
    await screen.findByText("Movie 1");
    await waitFor(() => expect(window.sessionStorage.getItem(RANDOM_KEY)).not.toBeNull());
    first.unmount();
    open();
    expect(await screen.findByText("Movie 1")).toBeTruthy();
    expect(api.getRandom).toHaveBeenCalledTimes(1);
  });

  it("the poster and the title lead to the movie, the bookmark does not", async () => {
    api.getRandom.mockResolvedValueOnce(answer(1));
    const { container } = open();
    await screen.findByText("Movie 1");
    const title = screen.getByRole("link", { name: "Movie 1" });
    expect(title.getAttribute("href")).toBe("/movies/1");
    const poster = container.querySelector('a[aria-hidden="true"]') as HTMLAnchorElement;
    expect(poster.getAttribute("href")).toBe("/movies/1");
    expect(poster.getAttribute("tabindex")).toBe("-1");
    expect(poster.contains(screen.getByRole("button", { name: /Movie 1/ }))).toBe(false);
  });

  it("does not show a movie kept in another language or without one, the chips stay", async () => {
    for (const lang of ["ru", undefined]) {
      window.sessionStorage.setItem(
        RANDOM_KEY,
        JSON.stringify({
          filters: { maxRuntime: 120 },
          shown: [1],
          movie: movie(1),
          wanted: false,
          lang,
        }),
      );
      api.getRandom.mockReset();
      api.getRandom.mockResolvedValueOnce(answer(2));
      const view = open("en");
      expect(await screen.findByText("Movie 2")).toBeTruthy();
      expect(screen.queryByText("Movie 1")).toBeNull();
      expect(api.getRandom.mock.calls[0][0]).toEqual({ maxRuntime: 120 });
      view.unmount();
    }
  });

  it("the bookmark goes through the toast with Undo and sends after it closes", async () => {
    api.getRandom.mockResolvedValueOnce(answer(1));
    open();
    await screen.findByText("Movie 1");
    const bookmark = screen.getByRole("button", { name: /Movie 1/ });
    expect(bookmark.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(bookmark);
    expect(bookmark.getAttribute("aria-pressed")).toBe("true");
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
    expect(screen.getByText(/^Added to/)).toBeTruthy();
    expect(api.postWatchlist).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(bookmark.getAttribute("aria-pressed")).toBe("false");
    expect(api.postWatchlist).not.toHaveBeenCalled();
  });

  it("tells a failure to the empty block with a retry", async () => {
    api.getRandom.mockRejectedValueOnce(new Error("down"));
    open();
    expect(await screen.findByText("Could not pick a movie. Please try again.")).toBeTruthy();
    api.getRandom.mockResolvedValueOnce(answer(4));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Movie 4")).toBeTruthy();
  });

  describe("on /random (the movie comes from the server HTML)", () => {
    function openRandom(initial: RandomMovie | null, lang: "ru" | "en" = "en") {
      return render(
        <LocaleProvider lang={lang}>
          <ToastProvider>
            <RandomMovieBlock options={options} page="random" initial={initial} />
          </ToastProvider>
        </LocaleProvider>,
      );
    }

    it("shows the given movie at once, without asking and without the search heading", () => {
      openRandom(movie(1));
      expect(screen.getByText("Movie 1")).toBeTruthy();
      expect(screen.queryByText("Not sure what to watch?")).toBeNull();
      expect(api.getRandom).not.toHaveBeenCalled();
    });

    it("the next movie does not repeat the one from the server, and the goal has the page", async () => {
      api.getRandom.mockResolvedValueOnce(answer(2));
      openRandom(movie(1));
      fireEvent.click(screen.getByRole("button", { name: "Another movie" }));
      expect(await screen.findByText("Movie 2")).toBeTruthy();
      expect(api.getRandom.mock.calls[0][1]).toEqual([1]);
      const track = (window as unknown as { umami: { track: ReturnType<typeof vi.fn> } }).umami
        .track;
      expect(track).toHaveBeenCalledWith("random_movie", { lang: "en", page: "random" });
    });

    it("a chip asks with the chip", async () => {
      api.getRandom.mockResolvedValueOnce(answer(2));
      openRandom(movie(1));
      fireEvent.click(screen.getByRole("button", { name: "Up to 2 hours" }));
      expect(await screen.findByText("Movie 2")).toBeTruthy();
      expect(api.getRandom.mock.calls[0][0]).toEqual({ maxRuntime: 120 });
    });

    it('"Back" brings the saved movie in place of the server one', async () => {
      window.sessionStorage.setItem(
        RANDOM_KEY,
        JSON.stringify({
          filters: {},
          shown: [3, 4],
          movie: movie(4),
          wanted: false,
          lang: "en",
        }),
      );
      openRandom(movie(1));
      expect(await screen.findByText("Movie 4")).toBeTruthy();
      expect(screen.queryByText("Movie 1")).toBeNull();
      expect(api.getRandom).not.toHaveBeenCalled();
    });

    it("without a movie from the server it asks itself and shows the retry button if that fails", async () => {
      api.getRandom.mockRejectedValue(new Error("down"));
      openRandom(null);
      expect(screen.getByText("Could not pick a movie. Please try again.")).toBeTruthy();
      expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
      api.getRandom.mockResolvedValueOnce(answer(7));
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText("Movie 7")).toBeTruthy();
    });
  });
});

describe("RandomMovieBlock on /random/<genre>", () => {
  function openFixed(fixed: { type: "movie" | "tv"; genre?: number }) {
    return render(
      <LocaleProvider lang="en">
        <ToastProvider>
          <RandomMovieBlock
            page="random"
            options={options}
            fixed={fixed}
            label="Random Horror Movie Generator"
          />
        </ToastProvider>
      </LocaleProvider>,
    );
  }

  it("has no chips and keeps the genre in every request", async () => {
    api.getRandom.mockResolvedValue(answer(1));
    openFixed({ type: "movie", genre: 27 });
    expect(await screen.findByText("Movie 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Genre/ })).toBeNull();
    expect(api.getRandom.mock.calls[0][0]).toEqual({ type: "movie", genre: 27 });
    api.getRandom.mockResolvedValue(answer(2));
    fireEvent.click(screen.getByRole("button", { name: "Another movie" }));
    expect(await screen.findByText("Movie 2")).toBeTruthy();
    expect(api.getRandom.mock.calls[1][0]).toEqual({ type: "movie", genre: 27 });
  });

  it("keeps its movie apart from the other pages", async () => {
    api.getRandom.mockResolvedValue(answer(1));
    openFixed({ type: "movie", genre: 27 });
    await screen.findByText("Movie 1");
    expect(window.sessionStorage.getItem(RANDOM_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(`${RANDOM_KEY}.type=movie&genre=27`)).not.toBeNull();
  });
});
