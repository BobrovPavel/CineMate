import type { NextConfig } from "next";

import {
  TMDB_FILE_PATTERN,
  TMDB_IMAGE_CACHE_CONTROL,
  TMDB_IMAGE_PROXY_PREFIX,
  TMDB_IMAGE_SIZES,
} from "./src/lib/tmdbImage";

// Only whitelisted sizes and file names match, so this is not an open proxy:
// any other path under /tmdb falls through to a 404 and never reaches TMDB.
const imageSource = `${TMDB_IMAGE_PROXY_PREFIX}/:size(${TMDB_IMAGE_SIZES.join("|")})/:file(${TMDB_FILE_PATTERN})`;

const nextConfig: NextConfig = {
  output: "standalone",
  async rewrites() {
    return [{ source: imageSource, destination: "https://image.tmdb.org/t/p/:size/:file" }];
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
