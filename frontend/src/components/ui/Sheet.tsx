"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

import { Tooltip } from "./Tooltip";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const SWIPE_CLOSE_PX = 80;

type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
};

/**
 * A bottom sheet on phones and a centred dialog from 768 px (DESIGN.md section 11).
 * Focus stays inside, `Esc`, the scrim and a downward swipe on the handle close it.
 */
export function Sheet({ open, onClose, title, children }: SheetProps) {
  const t = useT();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const node = panel.current;
    const focusables = () => Array.from(node?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    (focusables()[0] ?? node)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const onPointerDown = (event: PointerEvent) => {
    dragStart.current = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (dragStart.current === null) return;
    setDragY(Math.max(0, event.clientY - dragStart.current));
  };
  const onPointerUp = () => {
    if (dragStart.current === null) return;
    const swiped = dragY > SWIPE_CLOSE_PX;
    dragStart.current = null;
    setDragY(0);
    if (swiped) onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 bg-scrim backdrop-blur-xs"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
        className={cx(
          "animate-sheet-in relative flex max-h-[85dvh] w-full flex-col rounded-t-xl border border-b-0 border-line bg-surface shadow-pop outline-none",
          "md:max-w-120 md:rounded-xl md:border-b",
        )}
      >
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="flex h-6 shrink-0 touch-none items-center justify-center md:hidden"
        >
          <span aria-hidden="true" className="h-1 w-9 rounded-full bg-line-strong" />
        </div>
        <div className="flex items-center justify-between gap-3 px-4 pb-2 md:px-6 md:pt-4">
          <h2 id={titleId} className="font-display text-h2 font-semibold text-ink">
            {title}
          </h2>
          <Tooltip title={t("ui.close")}>
            {(trigger) => (
              <button
                type="button"
                aria-label={t("ui.close")}
                onClick={onClose}
                ref={trigger.ref}
                className="press inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-surface-3 text-ink hover:bg-hover"
              >
                <X size={20} aria-hidden="true" />
              </button>
            )}
          </Tooltip>
        </div>
        <div className="overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:px-6 md:pb-6">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
