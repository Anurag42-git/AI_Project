import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Keep the seed dataset out of the bundled app; it is only read by scripts/seed.ts.
  outputFileTracingExcludes: { '*': ['twiggy_genie_v1/**'] },
};

export default nextConfig;
