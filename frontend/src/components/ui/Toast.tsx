"use client";

import { useHref } from "@/lib/LocaleProvider";
import { AppLink } from "@/components/ui/AppLink";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { isPlainClick, splitToastMessage } from "@/lib/toastLink";

export const TOAST_DURATION_MS = 5000;

/** Why a toast went away: `action` means its button was pressed. */
export type ToastCloseReason = "timeout" | "action" | "dismissed" | "replaced" | "link";

/** The one link of a toast: its text is a part of `message`, the address is where it goes. */
export type ToastLink = {
  text: string;
  href: string;
  /**
   * Runs before the navigation; the page opens when it resolves to anything but `false`
   * (the deferred reaction is sent first, so the target page already sees it).
   */
  beforeNavigate?: () => boolean | void | Promise<boolean | void>;
};

export type ToastOptions = {
  message: string;
  link?: ToastLink;
  /** Label of the button on the toast ("Undo", "Retry"). */
  actionLabel?: string;
  onAction?: () => void;
  /** Called once, whatever the reason. The deferred reaction queue uses it to know when to send. */
  onClose?: (reason: ToastCloseReason) => void;
};

type ToastApi = {
  show: (options: ToastOptions) => void;
  dismiss: () => void;
};

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside ToastProvider");
  return api;
}

type Current = ToastOptions & { id: number };

/** One toast at a time, 5 seconds, announced politely (DESIGN.md sections 11 and 14). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const toHref = useHref();
  const [current, setCurrent] = useState<Current | null>(null);
  const currentRef = useRef<Current | null>(null);
  const nextId = useRef(1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const close = useCallback((reason: ToastCloseReason) => {
    const toast = currentRef.current;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    currentRef.current = null;
    setCurrent(null);
    toast?.onClose?.(reason);
  }, []);

  const show = useCallback(
    (options: ToastOptions) => {
      if (currentRef.current) close("replaced");
      const toast = { ...options, id: nextId.current++ };
      currentRef.current = toast;
      setCurrent(toast);
      timer.current = setTimeout(() => close("timeout"), TOAST_DURATION_MS);
    },
    [close],
  );

  const dismiss = useCallback(() => {
    if (currentRef.current) close("dismissed");
  }, [close]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const follow = useCallback(
    async (link: ToastLink) => {
      close("link");
      const ok = await link.beforeNavigate?.();
      if (ok !== false) router.push(toHref(link.href));
    },
    [close, router, toHref],
  );

  const renderMessage = (message: string, link: ToastLink) => {
    const { before, link: text, after } = splitToastMessage(message, link.text);
    return (
      <>
        {before}
        <AppLink
          href={toHref(link.href)}
          onClick={(event) => {
            if (!isPlainClick(event.nativeEvent)) return;
            event.preventDefault();
            void follow(link);
          }}
          // The tap zone grows to 44 px by an invisible layer, so the line looks the same.
          className="relative text-accent underline underline-offset-2 after:absolute after:-inset-x-1 after:-inset-y-3.5 after:content-['']"
        >
          {text}
        </AppLink>
        {after}
      </>
    );
  };

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4 md:bottom-6"
      >
        {current && (
          <div
            key={current.id}
            className="pointer-events-auto animate-rise-in flex max-w-120 items-center gap-3 rounded-lg bg-surface-3 py-2 pr-2 pl-4 text-small text-ink shadow-pop"
          >
            <span className="min-w-0 py-1">
              {current.link ? renderMessage(current.message, current.link) : current.message}
            </span>
            {current.actionLabel && (
              <button
                type="button"
                onClick={() => {
                  current.onAction?.();
                  close("action");
                }}
                className="press inline-flex min-h-11 shrink-0 items-center rounded-full px-3 font-semibold text-accent hover:bg-hover"
              >
                {current.actionLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
