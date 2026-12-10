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
      {
        source: imageSource,
        headers: [{ key: "Cache-Control", value: TMDB_IMAGE_CACHE_CONTROL }],
      },
    ];
  },
};

export default nextConfig;
