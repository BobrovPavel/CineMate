"use client";

import { Check, Copy, LogOut, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import { EmailLogin } from "@/components/EmailLogin";
import { PasskeyLogin } from "@/components/PasskeyLogin";
import { TelegramLogin } from "@/components/TelegramLogin";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { createProfileLink } from "@/lib/api";
import { useLocale, useT } from "@/lib/LocaleProvider";
import {
  isRedirectProvider,
  loginUrl,
  oauthStartUrl,
  saveCardState,
  type OAuthProvider,
} from "@/lib/profile";
import { qrDataUrl } from "@/lib/qr";

/** "Save your profile" (DESIGN.md, section 12): a personal secret link and its QR code. */
export function SaveCard({
  saved,
  oauth = [],
  signingOut,
  onSaved,
  onSignOut,
}: {
  saved: boolean;
  /** Provider sign-in methods to offer (ru pool, configured on the server). */
  oauth?: OAuthProvider[];
  signingOut: boolean;
  onSaved: () => void;
  onSignOut: () => void;
}) {
  const t = useT();
  const lang = useLocale();
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const state = saveCardState(saved);

  function providerLabel(provider: OAuthProvider): string {
    if (provider === "yandex") return t("profile.oauthYandex");
    if (provider === "google") return t("profile.oauthGoogle");
    return t("profile.oauthVk");
  }

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    qrDataUrl(url)
      .then((data) => {
        if (!cancelled) setQr(data);
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  async function createLink() {
    setBusy(true);
    try {
      const { token } = await createProfileLink();
      setUrl(loginUrl(window.location.origin, token, lang));
      setCopied(false);
      onSaved();
    } catch {
      toast.show({ message: t("profile.linkError") });
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      toast.show({ message: t("profile.copyError") });
    }
  }

  return (
    <section
      aria-labelledby="save-card-title"
      className="mt-6 flex flex-col gap-3 rounded-lg border border-accent p-4"
    >
      <div className="flex items-center gap-2">
        <ShieldCheck size={20} aria-hidden="true" className="text-accent" />
        <h2 id="save-card-title" className="text-title font-semibold text-ink">
          {state === "saved" ? t("profile.savedTitle") : t("profile.saveTitle")}
        </h2>
      </div>
      <p className="text-ink-2">
        {state === "saved" ? t("profile.savedText") : t("profile.saveText")}
      </p>

      {url && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          {qr && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qr}
              alt={t("profile.qrAlt")}
              width={192}
              height={192}
              className="rounded-md"
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p className="text-small text-ink-2">{t("profile.linkWarning")}</p>
            <input
              readOnly
              value={url}
              aria-label={t("profile.linkLabel")}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 w-full min-w-0 rounded-md border border-line-strong bg-surface px-3 text-small text-ink"
            />
            <Button
              variant="secondary"
              icon={copied ? Check : Copy}
              onClick={() => void copy()}
              className="self-start"
            >
              {copied ? t("profile.copied") : t("profile.copy")}
            </Button>
          </div>
        </div>
      )}

      {oauth.includes("passkey") && <PasskeyLogin saved={state === "saved"} onSaved={onSaved} />}

      {oauth.some((p) => p !== "passkey") && (
        <div className="flex flex-col gap-2">
          <p className="text-small text-ink-2">{t("profile.oauthTitle")}</p>
          <div className="flex flex-wrap gap-2">
            {oauth.filter(isRedirectProvider).map((provider) => (
              <a
                key={provider}
                href={oauthStartUrl(provider, lang)}
                className="press inline-flex h-11 items-center justify-center rounded-full border border-line-strong px-5 font-medium text-ink"
              >
                {providerLabel(provider)}
              </a>
            ))}
            {oauth.includes("telegram") && <TelegramLogin />}
          </div>
          {oauth.includes("email") && <EmailLogin />}
          <p className="text-small text-ink-2">{t("profile.oauthNote")}</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant={state === "saved" || url ? "outline" : "primary"}
          loading={busy}
          onClick={() => void createLink()}
        >
          {state === "saved" ? t("profile.newLink") : t("profile.createLink")}
        </Button>
        {state === "saved" && (
          <Button variant="ghost" icon={LogOut} loading={signingOut} onClick={onSignOut}>
            {t("profile.signOut")}
          </Button>
        )}
      </div>
    </section>
  );
}
