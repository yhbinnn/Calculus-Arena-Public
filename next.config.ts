import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  typedRoutes: true,
  // Images are rendered unoptimized. Keep the public optimizer from fetching private assets.
  images: { localPatterns: [] },
  // A build-time constant lets both bundlers remove review-only imports.
  env: {
    ARENA_DESIGN_REVIEW_ENABLED:
      process.env.VERCEL_ENV === "preview" ? "true" : "false",
  },
  outputFileTracingIncludes: {
    "/api/admin/questions": ["./public/question-assets/**/*"],
    "/api/battle/*": ["./public/battle/questions/*.png"],
  },
};

export default nextConfig;
