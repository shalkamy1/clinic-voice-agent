import type { NextConfig } from 'next';

const apiUrl = process.env.API_URL ?? 'http://localhost:3101';

const nextConfig: NextConfig = {
  // cypress/run.ts builds into its own folder, because `next build` saves the address of the API.
  distDir: process.env.DIST_DIR ?? '.next',

  // The browser only talks to this site, so the session cookie belongs to it (D-4).
  // `next build` saves the address, so set API_URL when building.
  rewrites: () => [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }],
  // The Arabic and English pages have separate root layouts, so there is no shared 404.
  experimental: { globalNotFound: true },
};

export default nextConfig;
