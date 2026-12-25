import { describe, expect, it } from "vitest";

import {
  WATCH_COUNTRY_KEY,
  chooseCountry,
  countryFromTimeZone,
  countryOptions,
  saveCountry,
  validCountry,
  watchGroups,
  watchState,
  type WatchData,
} from "./watch";

const svc = (id: number, name = `S${id}`) => ({ id, name, logo_path: `/l${id}.png` });
const data = (over: Partial<WatchData> = {}): WatchData => ({
  country: "US",
  source: "JustWatch",
  link: "https://www.themoviedb.org/movie/1/watch?locale=US",
  checked_at: "2026-12-01T00:00:00Z",
  subscription: [],
  free: [],
  ads: [],
  rent: [],
  buy: [],
  ...over,
});
const store = (value: string | null) => ({ getItem: () => value });

describe("country of the visitor", () => {
  it("comes from the browser time zone", () => {
    expect(countryFromTimeZone("Europe/Berlin")).toBe("DE");
    expect(countryFromTimeZone("Asia/Tokyo")).toBe("JP");
    expect(chooseCountry(store(null), "Europe/Paris")).toBe("FR");
  });

  it("falls back to US for an unknown or missing time zone", () => {
    expect(chooseCountry(store(null), "Mars/Olympus")).toBe("US");
    expect(chooseCountry(store(null), undefined)).toBe("US");
    expect(chooseCountry(undefined, "")).toBe("US");
  });

  it("the choice made earlier beats the time zone", () => {
    expect(chooseCountry(store("br"), "Europe/Paris")).toBe("BR");
  });

  it("a stored value that is not a supported country is ignored", () => {
    expect(chooseCountry(store("XX"), "Europe/Paris")).toBe("FR");
    expect(chooseCountry(store("<script>"), null)).toBe("US");
  });

  it("a blocked storage does not break the choice", () => {
    const blocked = {
      getItem: () => {
        throw new Error("denied");
      },
    };
    expect(chooseCountry(blocked, "Europe/Rome")).toBe("IT");
    expect(() =>
      saveCountry(
        {
          setItem: () => {
            throw new Error("denied");
          },
        },
        "IT",
      ),
    ).not.toThrow();
  });

  it("saves only the country code", () => {
    const seen: string[][] = [];
    saveCountry({ setItem: (k, v) => void seen.push([k, v]) }, "DE");
    expect(seen).toEqual([[WATCH_COUNTRY_KEY, "DE"]]);
    expect(validCountry(" de ")).toBe("DE");
    expect(validCountry("ZZ")).toBeNull();
  });

  it("the selector lists countries by name and keeps one that is not in the list", () => {
    const names = countryOptions("US").map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(countryOptions("US").find((c) => c.code === "DE")?.name).toBe("Germany");
    expect(countryOptions("KZ").some((c) => c.code === "KZ")).toBe(true);
  });
});

describe("services", () => {
  it("groups: Stream, Free (with ads, once), Rent, Buy; empty ones are left out", () => {
    const groups = watchGroups(
      data({ subscription: [svc(1)], free: [svc(2)], ads: [svc(2), svc(3)], buy: [svc(4)] }),
    );
    expect(groups.map((g) => g.group)).toEqual(["stream", "free", "buy"]);
    expect(groups[1].services.map((s) => s.id)).toEqual([2, 3]);
  });

  it("state: services, nothing to stream, or no data at all", () => {
    expect(watchState(data({ rent: [svc(1)] }))).toBe("services");
    expect(watchState(data())).toBe("none");
    expect(watchState(data({ checked_at: null }))).toBe("hidden"); // never checked
    expect(watchState(data({ link: null, rent: [svc(1)] }))).toBe("hidden");
    expect(watchState(null)).toBe("hidden");
  });
});
