"use client";

import { Mail } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/Button";
import { ApiError, requestEmailLink } from "@/lib/api";
import { useT } from "@/lib/LocaleProvider";
import { emailRequestResult, looksLikeEmail, type EmailRequestResult } from "@/lib/profile";

/** Sign-in by a one-time link sent to an email address (world pool). */
export function EmailLogin() {
  const t = useT();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<EmailRequestResult | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!looksLikeEmail(email)) {
      setResult("invalid");
      return;
    }
    setBusy(true);
    try {
      await requestEmailLink(email.trim());
      setResult("sent");
    } catch (e) {
      setResult(emailRequestResult(e instanceof ApiError ? e.status : null));
    } finally {
      setBusy(false);
    }
  }

  const messages: Record<EmailRequestResult, string> = {
    sent: t("profile.emailSent"),
    invalid: t("profile.emailInvalid"),
    limit: t("profile.emailLimit"),
    error: t("profile.emailError"),
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2" noValidate>
      <label htmlFor="email-login" className="text-small text-ink-2">
        {t("profile.emailTitle")}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="email-login"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          placeholder={t("profile.emailLabel")}
          aria-label={t("profile.emailLabel")}
          onChange={(e) => setEmail(e.target.value)}
          className="h-11 w-full min-w-0 rounded-md border border-line-strong bg-surface px-3 text-ink sm:max-w-80"
        />
        <Button type="submit" variant="secondary" icon={Mail} loading={busy}>
          {t("profile.emailSend")}
        </Button>
      </div>
      {result && (
        <p role="status" className="text-small text-ink-2">
          {messages[result]}
        </p>
      )}
      <p className="text-small text-ink-2">{t("profile.emailNote")}</p>
    </form>
  );
}
