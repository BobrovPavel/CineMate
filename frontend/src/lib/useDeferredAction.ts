"use client";

import { localePath } from "./langPath";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";

import { useToast, type ToastLink } from "@/components/ui/Toast";
import { ApiError } from "./api";
import { DeferredActions, type DeferredSpec } from "./deferredAction";
import { useLocale, useT } from "./LocaleProvider";

export type DeferredRun = {
  /** The toast text ("Liked: «…»"). */
  message: string;
  /** A link in the toast (the watchlist); it opens after the action has been sent. */
  link?: ToastLink;
  /** Shown when the request fails (with "Retry"). */
  errorMessage: string;
} & DeferredSpec;

/**
 * Any action with a movie that can be undone from a toast (DESIGN.md 11 and 18.3): the interface
 * changes at once, the request leaves when the toast closes, at the next action or when the page
 * is left (also inside the site); "Undo" rolls the interface back with no request at all.
 * Must be used under a `ToastProvider`.
 */
export function useDeferredAction() {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const lang = useLocale();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tRef = useRef(t);
  tRef.current = t;
  const langRef = useRef(lang);
  langRef.current = lang;
  const routerRef = useRef(router);
  routerRef.current = router;
  const errors = useRef(new WeakMap<DeferredSpec, string>());
  const actions = useRef<DeferredActions | null>(null);
  if (actions.current === null) {
    actions.current = new DeferredActions(({ spec, error, retry }) => {
      if (error instanceof ApiError && error.status === 401) {
        routerRef.current.replace(localePath(langRef.current, "/onboarding"));
        return;
      }
      toastRef.current.show({
        message: errors.current.get(spec) ?? tRef.current("movie.saveError"),
        actionLabel: tRef.current("common.retry"),
        onAction: retry,
      });
    });
  }
  const core = actions.current;

  // Leaving the page (a link inside the site, "Back", closing the tab): the pending action goes.
  useEffect(() => {
    const detach = core.attachPageHide(window);
    return () => {
      detach();
      void core.flush({ keepalive: true });
    };
  }, [core]);

  // One object while the page is open: effects that depend on it must not run again on every
  // render (their cleanup would send the pending action and close its toast at once).
  return useMemo(() => {
    /** Registers the message shown if the request of `spec` fails (used by `run` itself). */
    function register(spec: DeferredSpec, errorMessage: string): DeferredSpec {
      errors.current.set(spec, errorMessage);
      return spec;
    }

    /** Applies the action, shows the toast with "Undo" and defers the request. */
    function run(options: DeferredRun): DeferredSpec {
      const { message, link, errorMessage, ...rest } = options;
      const spec = register({ ...rest }, errorMessage);
      core.run(spec);
      toastRef.current.show({
        message,
        link: link && { ...link, beforeNavigate: () => core.flush() },
        actionLabel: tRef.current("ui.undo"),
        onAction: () => {
          if (core.undo(spec)) return;
          // Too late: say so after this toast has closed (a new one would close it).
          setTimeout(() => toastRef.current.show({ message: tRef.current("feed.undoLate") }), 0);
        },
      });
      return spec;
    }

    return { actions: core, run, register };
  }, [core]);
}
