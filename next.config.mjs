/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // The Next.js devtools indicator's drag handler calls releasePointerCapture
  // on a stale pointer id and throws NotFoundError into the console (upstream
  // bug, unguarded release after implicit capture loss under HMR). The editor
  // recompiles frequently, so this fires often. The dev overlay itself (error
  // reporting, route info on /_next) still works — only the draggable corner
  // button is disabled. Remove this line to get the indicator back.
  devIndicators: false,
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    "192.168.1.76",
    "192.168.1.*",
    "192.168.*.*",
    "*.local",
  ],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
