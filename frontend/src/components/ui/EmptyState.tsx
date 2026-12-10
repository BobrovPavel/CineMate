"use client";

import { CloudOff, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { cx } from "@/lib/cx";
import { useT } from "@/lib/LocaleProvider";

type EmptyStateProps = {
  icon: LucideIcon;
  title: string;
  text?: string;
  /** A `primary` or `secondary` button. */
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ icon: Icon, title, text, action, className }: EmptyStateProps) {
  return (
    <div className={cx("flex flex-col items-center gap-3 px-4 py-12 text-center", className)}>
      <span className="flex size-16 items-center justify-center rounded-full bg-surface-2 text-ink-2">
        <Icon size={24} aria-hidden="true" />
      </span>
      <h2 className="text-title font-semibold text-ink">{title}</h2>
      {text && <p className="max-w-80 text-body text-ink-2">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** A loading error: the same layout with `CloudOff` and a "Retry" button. */
export function ErrorState({
  text,
  onRetry,
  className,
}: {
  text?: string;
  onRetry: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <EmptyState
      icon={CloudOff}
      title={t("ui.errorTitle")}
      text={text}
      className={className}
      action={
        <Button variant="secondary" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      }
    />
  );
}
