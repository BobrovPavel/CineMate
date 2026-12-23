"use client";

import { AppLink } from "@/components/ui/AppLink";
import { useCallback, useEffect, useRef, useState } from "react";

import { CatalogCard } from "@/components/catalog/CatalogCard";
import { apiFetch } from "@/lib/api";
import { withQuery, type CatalogItem, type CatalogPageData } from "@/lib/catalog";
import { localePath } from "@/lib/langPath";
import { useLocale, useT } from "@/lib/LocaleProvider";

type Props = {
  initial: CatalogPageData;
  /** API query string of the first page without `page` (see `apiQuery`). */
  apiParams: string;
  /** Language-free path of the list and the filters kept in its query (not `page`). */
  path: string;
  filterQuery: Record<string, string>;
};

/**
 * The movies of a selection with infinite scroll. Every page also has an address of its own
 * (`?page=N`) and plain links to the previous and the next one, so a crawler without scripts
 * walks the whole list. Scrolling loads the next page and moves the address along.
 */
export function CatalogFeed({ initial, apiParams, path, filterQuery }: Props) {
  const lang = useLocale();
  const t = useT();
  const [items, setItems] = useState<CatalogItem[]>(initial.items);
  const [last, setLast] = useState(initial.page);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [saved, setSaved] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const loading = useRef(false);

  const hrefFor = useCallback(
    (page: number) =>
      localePath(lang, withQuery(path, { ...filterQuery, page: page > 1 ? page : undefined })),
    [lang, path, filterQuery],
  );

  const loadNext = useCallback(async () => {
    if (loading.current || last >= initial.pages) return;
    loading.current = true;
    setStatus("loading");
    try {
      const params = new URLSearchParams(apiParams);
      params.set("page", String(last + 1));
      const next = await apiFetch<CatalogPageData>(`/api/public/catalog?${params}`);
      setItems((current) => [...current, ...next.items]);
      setLast(next.page);
      setStatus("idle");
      const url = new URL(window.location.href);
      url.searchParams.set("page", String(next.page));
      window.history.replaceState(window.history.state, "", url);
    } catch {
      setStatus("error");
    } finally {
      loading.current = false;
    }
  }, [apiParams, initial.pages, last]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || status !== "idle" || last >= initial.pages) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadNext();
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadNext, status, last, initial.pages]);

  return (
    <div className="flex flex-col gap-6">
      {saved && (
        <p role="status" className="flex flex-wrap items-center gap-3 text-small text-ink-2">
          {t("movie.guestSaved")}
          <AppLink
            href={localePath(lang, "/onboarding")}
            className="press inline-flex h-9 items-center rounded-full bg-accent-strong px-4 text-on-accent"
          >
            {t("movie.guestContinue")}
          </AppLink>
        </p>
      )}
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {items.map((item) => (
          <CatalogCard key={item.id} item={item} lang={lang} onSaved={() => setSaved(true)} />
        ))}
      </ul>
      <div ref={sentinel} aria-hidden="true" />
      {status === "loading" && <p className="text-small text-ink-2">{t("catalog.loading")}</p>}
      {status === "error" && (
        <button
          type="button"
          onClick={() => void loadNext()}
          className="press w-fit rounded-full bg-surface-3 px-4 py-2 text-small text-ink"
        >
          {t("catalog.loadError")}
        </button>
      )}
      <nav
        aria-label={t("catalog.pageOf", { page: last, pages: initial.pages })}
        className="flex flex-wrap items-center gap-4 text-small"
      >
        {initial.page > 1 && (
          <AppLink href={hrefFor(initial.page - 1)} rel="prev" className="text-accent underline">
            {t("catalog.prev")}
          </AppLink>
        )}
        <span className="text-ink-2">{t("catalog.pageOf", { page: last, pages: initial.pages })}</span>
        {last < initial.pages && (
          <AppLink href={hrefFor(last + 1)} rel="next" className="text-accent underline">
            {t("catalog.next")}
          </AppLink>
        )}
      </nav>
    </div>
  );
}
