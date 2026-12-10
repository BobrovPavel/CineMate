import { notFound } from "next/navigation";

import { UiShowcase } from "./UiShowcase";

export const metadata = { title: "UI kit", robots: { index: false, follow: false } };

/** Component showcase for development only: production answers 404. */
export default function UiShowcasePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <UiShowcase />;
}
