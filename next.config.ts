import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["better-sqlite3", "playwright"],
  experimental: {
    agentUpgrade: "security",
  },
};

export default nextConfig;
