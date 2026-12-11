import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Builds a self-contained server (.next/standalone) so the Docker image needs no node_modules install.
  output: "standalone",
  // This folder is the project root, even with another lockfile at the repository root, so
  // the standalone server is always at .next/standalone/server.js.
  outputFileTracingRoot: __dirname,
  turbopack: { root: __dirname },
};

export default nextConfig;
