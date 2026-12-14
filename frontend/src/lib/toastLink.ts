export type ToastMessageParts = { before: string; link: string; after: string };

/**
 * Splits a toast message around the link text, so the link sits inside the sentence while the
 * translation strings stay plain text. Without the link text in the message, the link comes last.
 */
export function splitToastMessage(message: string, linkText: string): ToastMessageParts {
  const index = linkText ? message.indexOf(linkText) : -1;
  if (index === -1) return { before: message, link: linkText, after: "" };
  return {
    before: message.slice(0, index),
    link: linkText,
    after: message.slice(index + linkText.length),
  };
}

/** The toast link of a plain click: with a modifier key or a non-primary button, the browser opens it. */
export function isPlainClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
