import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Member photos live on the old software's server; they are resized and cached by our own CDN.
    remotePatterns: [{ protocol: 'https', hostname: 'app2023.13designstreet.com' }, { protocol: 'http', hostname: 'app2023.13designstreet.com' }],
    formats: ['image/webp'],
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === "production",
  },
};

export default nextConfig;

