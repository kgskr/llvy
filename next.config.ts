import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The compiled desktop approval test links mocks by module export name.
  experimental: { turbopackMangleExportNames: false },
};

export default nextConfig;
