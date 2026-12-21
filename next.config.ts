import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite loads its WASM/data files from disk; bundling it breaks those paths.
  serverExternalPackages: ["@electric-sql/pglite"],
  // getDb() applies SQL migrations at cold start, so ship them with every function.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
};

export default nextConfig;
