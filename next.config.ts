import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Résumé PDFs (up to 4 MB) are uploaded through a Server Action. Vercel
    // caps a request body at 4.5 MB, so this stays under it.
    serverActions: { bodySizeLimit: "4.1mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
