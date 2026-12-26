// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

const api = vi.hoisted(() => ({
  fetchCategoryPrefs: vi.fn(),
  fetchCategoryMovies: vi.fn(),
  postCategoryMode: vi.fn(async () => ({ ok: true })),
  postRating: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

import { HiddenCategoriesSection } from "@/components/HiddenCategoriesSection";
import { ToastProvider } from "@/components/ui/Toast";
import { LocaleProvider } from "@/lib/LocaleProvider";

const comedy = {
  kind: "genre",
  key: "35",
  name: "Comedy",
  disliked: 10,
  rated: 10,
  state: "hidden",
};
const marvel = {
  kind: "studio",
  key: "420",
  name: "Marvel Studios",
  disliked: 3,
  rated: 3,
  state: "hidden_manual",
};

function mount() {
  return render(
    <LocaleProvider lang="en">
      <ToastProvider>
        <HiddenCategoriesSection />
      </ToastProvider>
    </LocaleProvider>,
  );
}

async function settle() {
  await act(async () => {});
}

function open(name: string) {
  const row = screen.getByText(name).closest("li")!;
  fireEvent.click(row.querySelector("button[aria-expanded]")!);
  return row;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.values(api).forEach((fn) => fn.mockClear());
  api.fetchCategoryPrefs.mockResolvedValue([comedy, marvel]);
  api.fetchCategoryMovies.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("hidden categories section", () => {
  it("lists only the lowered categories; with none it says nothing is hidden", async () => {
    api.fetchCategoryPrefs.mockResolvedValue([]);
    mount();
    await settle();
    expect(screen.getByText("Nothing is hidden yet.")).toBeTruthy();
  });

  it("«Bring back to feed» removes the row at once, sends nothing until the toast closes", async () => {
    mount();
    await settle();
    open("Comedy");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Bring the category “Comedy” back to the feed",
      }),
    );
    expect(screen.queryByText("Comedy")).toBeNull();
    expect(screen.getByText("Marvel Studios")).toBeTruthy();
    expect(api.postCategoryMode).not.toHaveBeenCalled();
    api.fetchCategoryPrefs.mockResolvedValue([marvel]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.postCategoryMode).toHaveBeenCalledWith(
      "genre",
      "35",
      "show",
      false,
    );
  });

  it("«Undo» brings the row back with no request", async () => {
    mount();
    await settle();
    open("Comedy");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Bring the category “Comedy” back to the feed",
      }),
    );
    expect(screen.queryByText("Comedy")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("Comedy")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.postCategoryMode).not.toHaveBeenCalled();
  });

  it("a row whose open list made it not hidden stays until the list is closed", async () => {
    api.fetchCategoryMovies.mockResolvedValue([
      {
        movie_id: 7,
        title: "Movie Seven",
        title_ru: null,
        year: 2001,
        poster_path: null,
        value: -1,
      },
    ]);
    mount();
    await settle();
    const row = open("Comedy");
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Like: Movie Seven" }));
    api.fetchCategoryPrefs.mockResolvedValue([marvel]); // no longer hidden
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.postRating).toHaveBeenCalled();
    expect(screen.getByText("Comedy")).toBeTruthy();
    expect(
      screen.getByText("This category is in your feed like any other."),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: "Bring the category “Comedy” back to the feed",
      }),
    ).toBeNull();
    fireEvent.click(row.querySelector("button[aria-expanded]")!);
    expect(screen.queryByText("Comedy")).toBeNull();
    expect(screen.getByText("Marvel Studios")).toBeTruthy();
  });
});
