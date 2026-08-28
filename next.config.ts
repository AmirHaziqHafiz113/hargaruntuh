import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // Default is 1MB. Raised to cover the admin-only feed-preview upload
      // (src/operations/imports/feed-preview.ts), whose own MAX_FEED_FILE_BYTES
      // (src/ingestion/feed/limits.ts) is 5MB — headroom is left for
      // multipart/form-data overhead around the raw file bytes.
      bodySizeLimit: "6mb",
    },
  },
};

export default nextConfig;
