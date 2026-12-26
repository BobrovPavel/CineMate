// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

const api = vi.hoisted(() => ({
  fetchMe: vi.fn(),
  fetchReactions: vi.fn(),
  openSession: vi.fn(async () => ({ user_id: 1 })),
  postReactionRating: vi.fn(async () => ({})),
  postWatchlist: vi.fn(async () => ({})),
  deleteWatchlist: vi.fn(async () => ({})),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

import { CatalogReactions } from "@/components/catalog/CatalogReactions";
import {
  CatalogReactionsProvider,
  CatalogSavedPrompt,
} from "@/components/catalog/CatalogReactionsProvider";
import { GuestActions } from "@/components/movie/GuestActions";
import { ToastProvider } from "@/components/ui/Toast";
import { LocaleProvider } from "@/lib/LocaleProvider";

function catalog(ids = [7, 8]) {
  return render(
    <LocaleProvider lang="en">
      <CatalogReactionsProvider ids={ids}>
        <CatalogSavedPrompt />
        {ids.map((id) => (
          <div key={id} data-testid={`card-${id}`}>
            <CatalogReactions movieId={id} title={`Movie ${id}`} />
          </div>
        ))}
      </CatalogReactionsProvider>
    </LocaleProvider>,
  );
}

function card(id: number) {
  const scope = screen.getByTestId(`card-${id}`);
  return {
    like: scope.querySelector<HTMLButtonElement>('button[aria-label="Like"]')!,
    want: scope.querySelector<HTMLButtonElement>("button:nth-child(3)")!,
  };
}

async function settle() {
  await act(async () => {});
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.values(api).forEach((fn) => fn.mockClear());
  api.fetchMe.mockRejectedValue(new Error("401"));
  api.fetchReactions.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("catalogue reactions", () => {
  it("a like shows the Undo toast and sends nothing until it closes", async () => {
    catalog();
    await settle();
    fireEvent.click(card(7).like);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(card(7).like.getAttribute("aria-pressed")).toBe("true");
    expect(api.postReactionRating).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.postReactionRating).toHaveBeenCalledTimes(1);
  });

  it("Undo sends no request and creates no profile", async () => {
    catalog();
    await settle();
    fireEvent.click(card(7).like);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.postReactionRating).not.toHaveBeenCalled();
    expect(api.openSession).not.toHaveBeenCalled();
    expect(card(7).like.getAttribute("aria-pressed")).toBe("false");
  });

  it("the profile of a visitor is created when the reaction is sent", async () => {
    catalog();
    await settle();
    fireEvent.click(card(7).like);
    expect(api.openSession).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.openSession).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Want movies picked for your taste/)).toBeTruthy();
  });

  it("the bookmark pressed twice is taken off", async () => {
    catalog();
    await settle();
    fireEvent.click(card(7).want);
    expect(card(7).want.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(card(7).want);
    expect(card(7).want.getAttribute("aria-pressed")).toBe("false");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.postWatchlist).toHaveBeenCalledTimes(1);
    expect(api.deleteWatchlist).toHaveBeenCalledTimes(1);
  });

  it("asks for the marks of a visitor with a profile, once, and shows them", async () => {
    api.fetchMe.mockResolvedValue({ user_id: 1, pool: "ru", rated_count: 3 });
    api.fetchReactions.mockResolvedValue([{ movie_id: 7, user_value: 1, user_mark: null }]);
    catalog();
    await settle();
    expect(api.fetchReactions).toHaveBeenCalledTimes(1);
    expect(api.fetchReactions).toHaveBeenCalledWith([7, 8]);
    expect(card(7).like.getAttribute("aria-pressed")).toBe("true");
    // a rated movie has no bookmark (its place stays, so nothing jumps)
    expect(card(7).want.getAttribute("aria-hidden")).toBe("true");
    expect(card(8).want.getAttribute("aria-hidden")).toBeNull();
  });

  it("does not ask for marks without a profile", async () => {
    catalog();
    await settle();
    expect(api.fetchReactions).not.toHaveBeenCalled();
  });

  it("the onboarding offer is for a visitor without ratings only", async () => {
    api.fetchMe.mockResolvedValue({ user_id: 1, pool: "ru", rated_count: 3 });
    catalog();
    await settle();
    fireEvent.click(card(7).like);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.postReactionRating).toHaveBeenCalledTimes(1);
    expect(api.openSession).not.toHaveBeenCalled();
    expect(screen.queryByText(/Want movies picked for your taste/)).toBeNull();
  });
});

describe("GuestActions", () => {
  function guest() {
    return render(
      <LocaleProvider lang="en">
        <ToastProvider>
          <GuestActions movieId={5} title="Interstellar" />
        </ToastProvider>
      </LocaleProvider>,
    );
  }

  it("Undo leaves no profile and no request", async () => {
    guest();
    fireEvent.click(screen.getByRole("button", { name: "Like" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.openSession).not.toHaveBeenCalled();
    expect(api.postReactionRating).not.toHaveBeenCalled();
  });

  it("creates the profile when the reaction is sent and offers the onboarding", async () => {
    guest();
    fireEvent.click(screen.getByRole("button", { name: "Like" }));
    expect(api.openSession).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(api.openSession).toHaveBeenCalledTimes(1);
    expect(api.postReactionRating).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Want movies picked/)).toBeTruthy();
  });

  it("another button changes the reaction; a rated movie has no bookmark", async () => {
    guest();
    fireEvent.click(screen.getByRole("button", { name: "Like" }));
    fireEvent.click(screen.getByRole("button", { name: "Dislike" }));
    expect(screen.getByRole("button", { name: "Dislike" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Like" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(screen.queryByRole("button", { name: /Watchlist|Want/ })).toBeNull();
  });
});
