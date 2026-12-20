import { notFound } from "next/navigation";

/** Any address that is not a page: a real 404 (the localized `not-found.tsx` is shown). */
export default function UnknownPage(): never {
  notFound();
}
