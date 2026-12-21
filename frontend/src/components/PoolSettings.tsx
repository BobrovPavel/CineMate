"use client";

import { useState } from "react";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { postPool, type Me } from "@/lib/api";
import { clearFeed } from "@/lib/feed";
import { useT } from "@/lib/LocaleProvider";

/** Profile settings: the recommendation base, changed only here after the onboarding. */
export function PoolSettings({
  pool,
  onChange,
}: {
  pool: Me["pool"];
  onChange: (pool: Me["pool"]) => void;
}) {
  const t = useT();
  const [failed, setFailed] = useState(false);

  async function choose(next: Me["pool"]) {
    if (next === pool) return;
    setFailed(false);
    try {
      const result = await postPool(next);
      onChange(result.pool);
      // the cached feed was built on the other base
      clearFeed(window.sessionStorage);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-title font-semibold text-ink">{t("profile.pool")}</h2>
        <SegmentedControl
          label={t("profile.pool")}
          segments={[
            { value: "ru", label: t("profile.pool.ru") },
            { value: "world", label: t("profile.pool.world") },
          ]}
          value={pool}
          onChange={(next) => void choose(next)}
        />
      </div>
      <p className="text-small text-ink-3">{t("profile.pool.hint")}</p>
      {failed && (
        <p role="alert" className="text-small text-ink-2">
          {t("profile.pool.error")}
        </p>
      )}
    </div>
  );
}
