import type { NextConfig } from "next";

import { ENGLISH_PAGE_PATTERN } from "./src/lib/englishRewrite";
import {
  TMDB_FILE_PATTERN,
  TMDB_IMAGE_CACHE_CONTROL,
  TMDB_IMAGE_PROXY_PREFIX,
  TMDB_IMAGE_SIZES,
} from "./src/lib/tmdbImage";

// Only whitelisted sizes and file names match, so this is not an open proxy:
// any other path under /tmdb falls through to a 404 and never reaches TMDB.
const imageSource = `${TMDB_IMAGE_PROXY_PREFIX}/:size(${TMDB_IMAGE_SIZES.join("|")})/:file(${TMDB_FILE_PATTERN})`;

// English lives at the root, but its pages are routes of the `[lang]` segment under `/en`. This is
// a config rewrite, not a middleware one: a page rewritten by middleware is never cached (ISR).
// What is not a page is listed in `englishRewrite.ts`.

const nextConfig: NextConfig = {
  output: "standalone",
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", destination: "/en" },
        { source: `/:path(${ENGLISH_PAGE_PATTERN})`, destination: "/en/:path" },
      ],
      afterFiles: [{ source: imageSource, destination: "https://image.tmdb.org/t/p/:size/:file" }],
      fallback: [],
    };
  },
  async headers() {
    return [
      // The path of a login link holds a secret: never send it on as a Referer.
      { source: "/login/:token", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/ru/login/:token", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      {
        source: "/login/email/:token",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/ru/login/email/:token",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: imageSource,
        headers: [{ key: "Cache-Control", value: TMDB_IMAGE_CACHE_CONTROL }],
      },
    ];
  },
};

export default nextConfig;
