"use client";

import { AppLink } from "@/components/ui/AppLink";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ErrorState } from "@/components/ui/EmptyState";
import { ApiError, loginWithEmailLink } from "@/lib/api";
import { useHref, useT } from "@/lib/LocaleProvider";
import { tokenFromParam } from "@/lib/profile";

type Status = "working" | "unknown" | "error";

/** Opened from the letter: this device switches to the profile of the address. The link is
 * used by this page (a POST), not by opening the address, so mail scanners do not burn it. */
export default function EmailLoginPage() {
  const t = useT();
  const toHref = useHref();
  const params = useParams<{ token: string }>();
  const token = tokenFromParam(params.token);
  const [status, setStatus] = useState<Status>(token ? "working" : "unknown");
  const started = useRef(false);

  async function signIn(value: string) {
    setStatus("working");
    try {
      await loginWithEmailLink(value);
      // A full load so that every cached count and list is read again for the new profile.
      window.location.replace(toHref("/profile"));
    } catch (e) {
      setStatus(e instanceof ApiError && e.status === 404 ? "unknown" : "error");
    }
  }

  useEffect(() => {
    if (started.current || !token) return;
    started.current = true;
    void signIn(token);
  }, [token]);

  return (
    <main className="mx-auto flex w-full max-w-300 flex-col gap-4 px-4 py-10 md:px-6 xl:px-8">
      {status === "working" && (
        <p role="status" aria-busy="true" className="text-ink-2">
          {t("login.working")}
        </p>
      )}
      {status === "error" && token && (
        <ErrorState text={t("login.error")} onRetry={() => void signIn(token)} />
      )}
      {status === "unknown" && (
        <>
          <h1 className="font-display text-h1 font-semibold text-ink">{t("login.unknownTitle")}</h1>
          <p className="text-ink-2">{t("login.unknownText")}</p>
          <AppLink
            href={toHref("/")}
            className="press inline-flex h-11 w-fit items-center rounded-full bg-accent-strong px-5 text-on-accent"
          >
            {t("login.home")}
          </AppLink>
        </>
      )}
    </main>
  );
}
