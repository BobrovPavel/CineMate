import { cookies } from "next/headers";

import { THEME_COOKIE, pickTheme, type Theme } from "./theme";

/** Theme of the current request on the server: set on <html> so there is no flash. */
export async function getServerTheme(): Promise<Theme> {
  return pickTheme((await cookies()).get(THEME_COOKIE)?.value);
}
