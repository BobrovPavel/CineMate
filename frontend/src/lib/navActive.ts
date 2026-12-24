/** Whether a nav tab is highlighted on a page. `path` has no language prefix (`splitLangPath`). */
export function navTabActive(href: string, path: string): boolean {
  if (href === "/movies") return isBrowsePath(path);
  return path.startsWith(href);
}

/** The catalogue (`/movies`, `/movies/genre/...`) and series pages; a movie page
 *  (`/movies/<id>-<name>`, also its sub-pages) is reached from the feed and search alike. */
function isBrowsePath(path: string): boolean {
  if (path === "/series" || path.startsWith("/series/")) return true;
  if (path === "/movies") return true;
  if (!path.startsWith("/movies/")) return false;
  const segment = path.split("/")[2] ?? "";
  return segment === "" || !/^\d/.test(segment);
}
