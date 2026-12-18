"use client";

import { Search, X } from "lucide-react";
import { useRef, type InputHTMLAttributes } from "react";

import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

import { Tooltip } from "./Tooltip";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (value: string) => void;
};

export function SearchField({ value, onValueChange, placeholder, className, ...rest }: Props) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      role="search"
      className={cx(
        "flex h-12 items-center gap-2 rounded-full border border-transparent bg-surface-2 pr-1 pl-4 text-ink-3 transition-colors duration-150 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-accent",
        className,
      )}
    >
      <Search size={20} aria-hidden="true" className="shrink-0" />
      <input
        ref={input}
        type="search"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        placeholder={placeholder ?? t("ui.searchPlaceholder")}
        aria-label={rest["aria-label"] ?? t("ui.search")}
        enterKeyHint="search"
        autoComplete="off"
        className="h-full min-w-0 flex-1 appearance-none bg-transparent text-base text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
        {...rest}
      />
      {value && (
        <Tooltip title={t("ui.clear")}>
          {(trigger) => (
            <button
              type="button"
              aria-label={t("ui.clear")}
              onClick={() => {
                onValueChange("");
                input.current?.focus();
              }}
              ref={trigger.ref}
              className="press inline-flex size-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-hover hover:text-ink"
            >
              <X size={20} aria-hidden="true" />
            </button>
          )}
        </Tooltip>
      )}
    </div>
  );
}
