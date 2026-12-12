import { fileURLToPath } from "node:url";

// This folder is the project root, even with another lockfile at the repository root, so the
// standalone server is always at .next/standalone/server.js.
const projectRoot = fileURLToPath(new URL(".", import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: { useTypeScriptCli: false },
  // Builds a self-contained server (.next/standalone) so the Docker image needs no node_modules install.
  output: "standalone",
  outputFileTracingRoot: projectRoot,
  turbopack: { root: projectRoot },
};

export default nextConfig;

