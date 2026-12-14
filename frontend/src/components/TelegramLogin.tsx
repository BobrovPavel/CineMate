"use client";

import { useEffect, useRef } from "react";

import { telegramWidget } from "@/lib/api";

/** Telegram login widget: the server gives the bot and a return address with a fresh state;
 * Telegram's script draws the button and sends the browser back signed. Hidden on any error. */
export function TelegramLogin() {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const host = box.current;
    telegramWidget()
      .then(({ bot, auth_url }) => {
        if (cancelled || !host) return;
        const script = document.createElement("script");
        script.async = true;
        script.src = "https://telegram.org/js/telegram-widget.js?22";
        script.setAttribute("data-telegram-login", bot);
        script.setAttribute("data-size", "large");
        script.setAttribute("data-radius", "22");
        script.setAttribute("data-auth-url", auth_url);
        host.replaceChildren(script);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      host?.replaceChildren();
    };
  }, []);

  return <div ref={box} className="flex min-h-11 items-center" />;
}
