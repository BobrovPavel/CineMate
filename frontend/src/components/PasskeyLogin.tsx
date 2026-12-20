"use client";

import { Fingerprint } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  ApiError,
  passkeyLoginOptions,
  passkeyLoginVerify,
  passkeyRegisterOptions,
  passkeyRegisterVerify,
} from "@/lib/api";
import { useHref, useT } from "@/lib/LocaleProvider";
import {
  authenticationToJson,
  creationOptions,
  passkeyFailure,
  registrationToJson,
  requestOptions,
  supportsPasskeys,
} from "@/lib/passkey";

/** Sign-in by fingerprint, Face ID or the device PIN. Hidden when the browser has no passkeys.
 * Adding one saves the profile; signing in switches this device to the passkey's profile. */
export function PasskeyLogin({ saved, onSaved }: { saved: boolean; onSaved: () => void }) {
  const t = useT();
  const toHref = useHref();
  const toast = useToast();
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState<"add" | "login" | null>(null);

  useEffect(() => setSupported(supportsPasskeys(window)), []);

  async function run(kind: "add" | "login", action: () => Promise<void>) {
    setBusy(kind);
    try {
      await action();
    } catch (e) {
      const failure = passkeyFailure(e, e instanceof ApiError ? e.status : null);
      if (failure !== "cancelled") {
        toast.show({ message: t(failure === "rejected" ? "passkey.rejected" : "passkey.error") });
      }
    } finally {
      setBusy(null);
    }
  }

  const add = () =>
    run("add", async () => {
      const options = creationOptions(await passkeyRegisterOptions());
      const created = await navigator.credentials.create({ publicKey: options });
      if (!created) return;
      await passkeyRegisterVerify(registrationToJson(created as never));
      onSaved();
      toast.show({ message: t("passkey.added") });
    });

  const login = () =>
    run("login", async () => {
      const options = requestOptions(await passkeyLoginOptions());
      const answer = await navigator.credentials.get({ publicKey: options });
      if (!answer) return;
      await passkeyLoginVerify(authenticationToJson(answer as never));
      // A full load so that every cached count and list is read again for the new profile.
      window.location.replace(toHref("/profile"));
    });

  if (!supported) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {!saved && (
          <Button
            variant="secondary"
            icon={Fingerprint}
            loading={busy === "login"}
            onClick={() => void login()}
          >
            {t("passkey.login")}
          </Button>
        )}
        <Button
          variant="secondary"
          icon={Fingerprint}
          loading={busy === "add"}
          onClick={() => void add()}
        >
          {t("passkey.add")}
        </Button>
      </div>
      <p className="text-small text-ink-2">{t("passkey.note")}</p>
    </div>
  );
}
