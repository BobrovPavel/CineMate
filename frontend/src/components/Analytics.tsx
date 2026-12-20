"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { ANALYTICS_SCRIPT_SRC, beforeSend, isTrackedPath, parseSiteConfig } from "@/lib/analytics";

if (typeof window !== "undefined") {
  (window as unknown as { cinemateBeforeSend?: typeof beforeSend }).cinemateBeforeSend = beforeSend;
}

/** Umami tracker, loaded from our own domain. The site ID comes from `/api/site-config` at run
 *  time (the cached pages cannot hold it); without an ID nothing is added to the page. Never on
 *  /dev. No cookies, no IP storage on the server side; Do Not Track is respected. */
export function Analytics() {
  const pathname = usePathname();
  const [websiteId, setWebsiteId] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    fetch("/api/site-config", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled) setWebsiteId(parseSiteConfig(data));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!websiteId || !isTrackedPath(pathname)) return null;
  return (
    <Script
      src={ANALYTICS_SCRIPT_SRC}
      data-website-id={websiteId}
      data-do-not-track="true"
      data-before-send="cinemateBeforeSend"
      strategy="afterInteractive"
    />
  );
}
