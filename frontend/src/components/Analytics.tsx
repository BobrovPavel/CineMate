"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";

import { ANALYTICS_SCRIPT_SRC, beforeSend, isTrackedPath } from "@/lib/analytics";

if (typeof window !== "undefined") {
  (window as unknown as { cinemateBeforeSend?: typeof beforeSend }).cinemateBeforeSend = beforeSend;
}

/** Umami tracker, loaded from our own domain. Rendered by the layout only when `UMAMI_WEBSITE_ID`
 *  is set; never on /dev. No cookies, no IP storage on the server side. */
export function Analytics({ websiteId }: { websiteId: string }) {
  const pathname = usePathname();
  if (!isTrackedPath(pathname)) return null;
  return (
    <Script
      src={ANALYTICS_SCRIPT_SRC}
      data-website-id={websiteId}
      data-before-send="cinemateBeforeSend"
      strategy="afterInteractive"
    />
  );
}
