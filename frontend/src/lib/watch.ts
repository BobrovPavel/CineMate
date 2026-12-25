import { countryName } from "./countries";

/** Where to watch: `GET /api/public/movies/{id}/watch?country=` (TMDB data, which is JustWatch's). */
export type WatchService = { id: number; name: string; logo_path: string | null };

export type WatchData = {
  country: string;
  /** Must be shown next to the data (JustWatch). */
  source: string;
  /** The movie's page on TMDB, where the direct links to the services are. */
  link: string | null;
  checked_at: string | null;
  subscription: WatchService[];
  free: WatchService[];
  ads: WatchService[];
  rent: WatchService[];
  buy: WatchService[];
};

/** The country the server renders into the HTML (the page is the same for every visitor). */
export const DEFAULT_WATCH_COUNTRY = "US";
export const WATCH_COUNTRY_KEY = "cinemate:watch-country";

/** The groups the block shows, in order. «Free» also holds the services with ads. */
export const WATCH_GROUPS = ["stream", "free", "rent", "buy"] as const;
export type WatchGroup = (typeof WATCH_GROUPS)[number];

/** Countries JustWatch covers: what the selector offers and what a time zone may resolve to. */
export const WATCH_COUNTRIES: readonly string[] = [
  "AE", "AL", "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CL", "CO", "CR", "CZ", "DE", "DK",
  "EC", "EE", "EG", "ES", "FI", "FR", "GB", "GR", "HK", "HR", "HU", "ID", "IE", "IL", "IN", "IS",
  "IT", "JP", "KR", "LT", "LV", "MX", "MY", "NL", "NO", "NZ", "PE", "PH", "PL", "PT", "RO", "RS",
  "SA", "SE", "SG", "SI", "SK", "TH", "TR", "TW", "UA", "US", "VE", "ZA",
];

/** IANA time zone → country, for the zones of the countries above; the rest fall back to US. */
const TIME_ZONE_COUNTRY: Readonly<Record<string, string>> = {
  "Europe/London": "GB", "Europe/Belfast": "GB", "Europe/Dublin": "IE", "Europe/Paris": "FR",
  "Europe/Berlin": "DE", "Europe/Busingen": "DE", "Europe/Madrid": "ES", "Atlantic/Canary": "ES",
  "Europe/Rome": "IT", "Europe/Amsterdam": "NL", "Europe/Brussels": "BE", "Europe/Zurich": "CH",
  "Europe/Vienna": "AT", "Europe/Stockholm": "SE", "Europe/Oslo": "NO", "Europe/Copenhagen": "DK",
  "Europe/Helsinki": "FI", "Atlantic/Reykjavik": "IS", "Europe/Lisbon": "PT",
  "Atlantic/Madeira": "PT", "Atlantic/Azores": "PT", "Europe/Warsaw": "PL", "Europe/Prague": "CZ",
  "Europe/Bratislava": "SK", "Europe/Budapest": "HU", "Europe/Bucharest": "RO",
  "Europe/Sofia": "BG", "Europe/Athens": "GR", "Europe/Zagreb": "HR", "Europe/Belgrade": "RS",
  "Europe/Ljubljana": "SI", "Europe/Tirane": "AL", "Europe/Tallinn": "EE", "Europe/Riga": "LV",
  "Europe/Vilnius": "LT", "Europe/Kyiv": "UA", "Europe/Kiev": "UA", "Europe/Istanbul": "TR",
  "Asia/Istanbul": "TR", "Asia/Jerusalem": "IL", "Asia/Tel_Aviv": "IL", "Asia/Dubai": "AE",
  "Asia/Riyadh": "SA", "Africa/Cairo": "EG", "Africa/Johannesburg": "ZA", "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN", "Asia/Bangkok": "TH", "Asia/Jakarta": "ID", "Asia/Makassar": "ID",
  "Asia/Jayapura": "ID", "Asia/Kuala_Lumpur": "MY", "Asia/Singapore": "SG", "Asia/Manila": "PH",
  "Asia/Hong_Kong": "HK", "Asia/Taipei": "TW", "Asia/Seoul": "KR", "Asia/Tokyo": "JP",
  "Australia/Sydney": "AU", "Australia/Melbourne": "AU", "Australia/Brisbane": "AU",
  "Australia/Perth": "AU", "Australia/Adelaide": "AU", "Australia/Darwin": "AU",
  "Australia/Hobart": "AU", "Pacific/Auckland": "NZ", "America/Toronto": "CA",
  "America/Vancouver": "CA", "America/Edmonton": "CA", "America/Winnipeg": "CA",
  "America/Halifax": "CA", "America/St_Johns": "CA", "America/Regina": "CA",
  "America/Mexico_City": "MX", "America/Monterrey": "MX", "America/Cancun": "MX",
  "America/Tijuana": "MX", "America/Sao_Paulo": "BR", "America/Manaus": "BR",
  "America/Fortaleza": "BR", "America/Bahia": "BR", "America/Argentina/Buenos_Aires": "AR",
  "America/Buenos_Aires": "AR", "America/Santiago": "CL", "America/Bogota": "CO",
  "America/Lima": "PE", "America/Caracas": "VE", "America/Guayaquil": "EC",
  "America/Costa_Rica": "CR", "America/New_York": "US", "America/Chicago": "US",
  "America/Denver": "US", "America/Los_Angeles": "US", "America/Phoenix": "US",
  "America/Anchorage": "US", "Pacific/Honolulu": "US",
};

/** Country of an IANA time zone among the supported ones; `null` when unknown. */
export function countryFromTimeZone(timeZone: string | null | undefined): string | null {
  const code = timeZone ? TIME_ZONE_COUNTRY[timeZone] : undefined;
  return code && WATCH_COUNTRIES.includes(code) ? code : null;
}

/** A stored or typed code when it is a supported country (any case), else `null`. */
export function validCountry(code: string | null | undefined): string | null {
  const upper = (code ?? "").trim().toUpperCase();
  return WATCH_COUNTRIES.includes(upper) ? upper : null;
}

type ReadStore = Pick<Storage, "getItem">;

/** The visitor's country: the one chosen earlier, else by the browser's time zone, else US.
 *  Only this code ever goes to the server; the IP address is not used. */
export function chooseCountry(
  stored: ReadStore | undefined,
  timeZone: string | null | undefined,
): string {
  let saved: string | null = null;
  try {
    saved = validCountry(stored?.getItem(WATCH_COUNTRY_KEY));
  } catch {
    // storage blocked: fall through to the time zone
  }
  return saved ?? countryFromTimeZone(timeZone) ?? DEFAULT_WATCH_COUNTRY;
}

/** Remembers the chosen country in the browser; a blocked storage is not an error. */
export function saveCountry(store: Pick<Storage, "setItem"> | undefined, code: string): void {
  try {
    store?.setItem(WATCH_COUNTRY_KEY, code);
  } catch {
    // ignore
  }
}

/** The groups with their services: Stream, Free (with ads), Rent, Buy; empty ones left out. */
export function watchGroups(data: WatchData): { group: WatchGroup; services: WatchService[] }[] {
  const free = [...data.free];
  for (const s of data.ads) if (!free.some((f) => f.id === s.id)) free.push(s);
  return [
    { group: "stream" as const, services: data.subscription },
    { group: "free" as const, services: free },
    { group: "rent" as const, services: data.rent },
    { group: "buy" as const, services: data.buy },
  ].filter((g) => g.services.length > 0);
}

export function hasServices(data: WatchData | null | undefined): boolean {
  return !!data && watchGroups(data).length > 0;
}

/**
 * What the block shows: `services` (with the link), `none` (the movie is nowhere to stream in
 * the country: a message and the selector) or `hidden` (no data at all: never checked or no TMDB
 * page to send to).
 */
export function watchState(data: WatchData | null | undefined): "services" | "none" | "hidden" {
  if (!data || !data.link || !data.checked_at) return "hidden";
  return hasServices(data) ? "services" : "none";
}

/** Countries of the selector: the supported ones by name, plus `current` if it is not among them. */
export function countryOptions(current: string): { code: string; name: string }[] {
  const codes = WATCH_COUNTRIES.includes(current) ? WATCH_COUNTRIES : [...WATCH_COUNTRIES, current];
  return codes
    .map((code) => ({ code, name: countryName(code, "en") }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** The only request the browser makes for another country: the id and the country code. */
export function watchUrl(movieId: number, country: string): string {
  return `/api/public/movies/${movieId}/watch?country=${encodeURIComponent(country)}`;
}

/**
 * What the block does after the first paint: nothing (the server's HTML already is the visitor's
 * country, or the movie has no data anywhere) or load `country`. Without the server's data
 * (`initial` absent: the logged-in page, a failed server request) it always loads.
 */
export function planWatch(
  initial: WatchData | undefined,
  stored: ReadStore | undefined,
  timeZone: string | null | undefined,
): { load: string | null } {
  if (initial && watchState(initial) === "hidden") return { load: null };
  const country = chooseCountry(stored, timeZone);
  if (initial && country === initial.country) return { load: null };
  return { load: country };
}
