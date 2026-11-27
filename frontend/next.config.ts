import type { NextConfig } from "next";

const API = process.env.BRMS_API_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  sassOptions: { silenceDeprecations: ["mixed-decls", "import", "global-builtin", "legacy-js-api"] },
  async rewrites() {
    // Same-origin proxy for the REST API so the browser never needs CORS; WebSocket connects directly.
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};

export default nextConfig;
