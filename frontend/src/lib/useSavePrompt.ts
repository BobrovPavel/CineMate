"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { postSavePromptEvent } from "./api";
import {
  chooseReason,
  parseState,
  withDismissal,
  withShown,
  withVisit,
  type Moment,
  type PromptState,
  type SavePromptReason,
} from "./savePrompt";

const STATE_KEY = "cinemate.savePrompt";
const VISIT_KEY = "cinemate.savePrompt.visit";

function readState(): PromptState {
  try {
    return parseState(window.localStorage.getItem(STATE_KEY));
  } catch {
    return parseState(null);
  }
}

function writeState(state: PromptState): void {
  try {
    window.localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage is blocked: the rules fall back to "at most one offer per page load".
  }
}

function visitShown(): boolean {
  try {
    return window.sessionStorage.getItem(VISIT_KEY) === "1";
  } catch {
    return false;
  }
}

/** Onboarding counts as this visit's offer: nothing is offered during it or right after it. */
export function markVisitShown(): void {
  try {
    window.sessionStorage.setItem(VISIT_KEY, "1");
  } catch {
    // see writeState
  }
}

/** Remember the first visit (the "second visit" rule counts from it). */
export function touchVisit(): void {
  writeState(withVisit(readState(), Date.now()));
}

export type SavePromptApi = {
  /** The reason being offered now; `null` when nothing is offered. */
  reason: SavePromptReason | null;
  /** Offer at a moment of value if the rules allow it; returns the reason or `null`. */
  request: (moment: Omit<Moment, "visitShown">) => SavePromptReason | null;
  /** "Save profile" was chosen. */
  click: () => void;
  /** "Not now": counts towards the pause. */
  dismiss: () => void;
  /** The offer goes away without an answer (not counted as "Not now"). */
  leave: () => void;
};

/** Offers saving the profile; one offer per visit, a pause after two "Not now". */
export function useSavePrompt(): SavePromptApi {
  const [reason, setReason] = useState<SavePromptReason | null>(null);
  const current = useRef<SavePromptReason | null>(null);

  useEffect(() => touchVisit(), []);

  const request = useCallback((moment: Omit<Moment, "visitShown">) => {
    if (current.current) return null;
    const now = Date.now();
    const state = withVisit(readState(), now);
    const next = chooseReason(state, { ...moment, visitShown: visitShown() }, now);
    if (!next) {
      writeState(state);
      return null;
    }
    writeState(withShown(state, next));
    markVisitShown();
    current.current = next;
    setReason(next);
    void postSavePromptEvent("shown", next).catch(() => {});
    return next;
  }, []);

  const click = useCallback(() => {
    const clicked = current.current;
    current.current = null;
    setReason(null);
    if (clicked) void postSavePromptEvent("clicked", clicked).catch(() => {});
  }, []);

  const dismiss = useCallback(() => {
    if (!current.current) return;
    current.current = null;
    setReason(null);
    writeState(withDismissal(readState(), Date.now()));
  }, []);

  const leave = useCallback(() => {
    current.current = null;
    setReason(null);
  }, []);

  return { reason, request, click, dismiss, leave };
}
