import QRCode from "qrcode";

/** Scanners need dark modules on a light ground in every theme, so these colours are fixed. */
const QR_DARK = "#000000";
const QR_LIGHT = "#ffffff";

/** A PNG data URL with the QR code of `text`; made in the browser, nothing leaves the page. */
export function qrDataUrl(text: string, size = 192): Promise<string> {
  return QRCode.toDataURL(text, {
    margin: 2,
    width: size,
    errorCorrectionLevel: "M",
    color: { dark: QR_DARK, light: QR_LIGHT },
  });
}
