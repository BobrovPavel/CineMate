"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";

import {
  loadEnabled,
  newYearAvailable,
  parseMode,
  saveEnabled,
} from "@/lib/newyear";

/** `none`: outside the period (or forced off); `on`/`off`: the user's own switch. */
type State = "none" | "on" | "off";

type NewYearValue = {
  /** The period is on, so the switch is shown. */
  available: boolean;
  /** The look is visible. */
  enabled: boolean;
  toggle: () => void;
};

const listeners = new Set<() => void>();
// Storage may be blocked, so the choice also lives in memory for the tab.
let override: State | null = null;

function subscribe(onChange: () => void): () => void {
  // A change made in another tab wins over this tab's in-memory choice.
  const onStorage = () => {
    override = null;
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function read(): State {
  if (!newYearAvailable(new Date(), parseMode(process.env.NEXT_PUBLIC_NEWYEAR))) return "none";
  return loadEnabled(storage()) ? "on" : "off";
}

function snapshot(): State {
  const base = read();
  return base === "none" || override === null ? base : override;
}

const NewYearContext = createContext<NewYearValue>({
  available: false,
  enabled: false,
  toggle: () => {},
});

export function useNewYear(): NewYearValue {
  return useContext(NewYearContext);
}

/** Decides once per client whether the look is on; the server renders without it. */
export function NewYearProvider({ children }: { children: React.ReactNode }) {
  const state = useSyncExternalStore(subscribe, snapshot, () => "none" as State);
  const enabled = state === "on";
  const value = useMemo<NewYearValue>(
    () => ({
      available: state !== "none",
      enabled,
      toggle: () => {
        const next = snapshot() === "on" ? "off" : "on";
        override = next;
        saveEnabled(storage(), next === "on");
        listeners.forEach((l) => l());
      },
    }),
    [state, enabled],
  );
  useEffect(() => {
    const root = document.documentElement;
    if (enabled) root.dataset.newyear = "on";
    else delete root.dataset.newyear;
    return () => {
      delete root.dataset.newyear;
    };
  }, [enabled]);
  return <NewYearContext.Provider value={value}>{children}</NewYearContext.Provider>;
}
