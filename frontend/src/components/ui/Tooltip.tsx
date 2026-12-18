"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import {
  describedBy,
  placeTooltip,
  TOOLTIP_HOVER_DELAY_MS,
  TOOLTIP_MARGIN,
  TOOLTIP_MAX_WIDTH,
  type TooltipPlacement,
} from "@/lib/tooltip";

/** What the trigger element must receive: spread these onto the button. */
export type TooltipTriggerProps = {
  ref: (node: HTMLElement | null) => void;
  /** Only for a tooltip with a body: a title-only tip repeats the button label. */
  "aria-describedby"?: string;
};

type Props = {
  title: string;
  /** Optional body. Without it the tooltip is a one-line title. */
  text?: string;
  /** Renders the trigger (a button) and spreads the given props onto it. */
  children: (props: TooltipTriggerProps) => ReactNode;
};

/**
 * A tooltip for an icon button or an action with a non-obvious result (DESIGN.md section 11).
 * Mouse hover shows it after 400 ms, keyboard focus at once; leaving, blur, `Esc` and a press hide
 * it. Touch never shows it. Rendered in a portal, so a card or a poster cannot clip it.
 */
export function Tooltip({ title, text, children }: Props) {
  const id = useId();
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<TooltipPlacement | null>(null);

  const setAnchor = useCallback((node: HTMLElement | null) => {
    anchor.current = node;
  }, []);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const node = anchor.current;
    if (!node) return;
    const hide = () => {
      clearTimeout(timer.current);
      setOpen(false);
    };
    const onEnter = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setOpen(true), TOOLTIP_HOVER_DELAY_MS);
    };
    const onFocus = () => {
      if (node.matches(":focus-visible")) {
        clearTimeout(timer.current);
        setOpen(true);
      }
    };
    node.addEventListener("pointerenter", onEnter);
    node.addEventListener("pointerleave", hide);
    node.addEventListener("focus", onFocus);
    node.addEventListener("blur", hide);
    node.addEventListener("click", hide);
    return () => {
      clearTimeout(timer.current);
      node.removeEventListener("pointerenter", onEnter);
      node.removeEventListener("pointerleave", hide);
      node.removeEventListener("focus", onFocus);
      node.removeEventListener("blur", hide);
      node.removeEventListener("click", hide);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const hide = () => setOpen(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const a = anchor.current?.getBoundingClientRect();
    const b = tip.current?.getBoundingClientRect();
    if (!a || !b) return;
    setPlacement(
      placeTooltip(
        { left: a.left, top: a.top, width: a.width, height: a.height },
        { width: b.width, height: b.height },
        { width: document.documentElement.clientWidth, height: window.innerHeight },
      ),
    );
  }, [open, title, text]);

  const shown = open && placement !== null;

  return (
    <>
      {children({ ref: setAnchor, "aria-describedby": describedBy(id, text) })}
      {mounted &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            style={{
              left: placement?.left ?? 0,
              top: placement?.top ?? 0,
              maxWidth: `min(${TOOLTIP_MAX_WIDTH}px, calc(100vw - ${2 * TOOLTIP_MARGIN}px))`,
            }}
            className={`pointer-events-none fixed z-60 w-max rounded-md border border-line bg-surface-3 p-3 shadow-pop transition-opacity duration-150 ease-standard ${
              shown ? "opacity-100" : "invisible opacity-0"
            }`}
          >
            <p className="text-small font-semibold text-ink">{title}</p>
            {text && <p className="text-small text-ink-2">{text}</p>}
          </div>,
          document.body,
        )}
    </>
  );
}
