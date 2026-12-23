import type { NextConfig } from "next";
import os from "node:os";

function localLanHosts(): string[] {
  const hosts = new Set<string>(["127.0.0.1", "localhost"]);
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const net of nets ?? []) {
      if (net.family === "IPv4" && !net.internal) {
        hosts.add(net.address);
      }
    }
  }
  const extra = process.env.ALLOWED_DEV_ORIGINS?.split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  for (const host of extra ?? []) hosts.add(host);
  return [...hosts];
}

const nextConfig: NextConfig = {
  // Custom server binds 0.0.0.0; browsers use 127.0.0.1/LAN IPs for HMR websockets.
  allowedDevOrigins: localLanHosts(),
  // Has a native part, which can't be bundled. Used when YPERSISTENCE is set.
  serverExternalPackages: ["y-leveldb"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Content-Security-Policy",
            value: "base-uri 'self'; object-src 'none'",
          },
        ],
      },
      {
        // Only the read-only view at /embed may sit in a frame on another site.
        // This comes second: for a repeated header, the last match wins.
        source: "/((?!embed$).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          },
        ],
      },
    ];
  },
  async rewrites() {
    const origin = process.env.ROOM_SERVICE_ORIGIN?.replace(/\/$/, "");
    return {
      beforeFiles: [
        // Room links get their own link-preview text while both pages stay
        // static: served from the CDN, no function call per visit.
        {
          source: "/",
          has: [{ type: "query" as const, key: "room" }],
          destination: "/shared",
        },
        ...(origin
          ? [
              {
                source: "/api/rooms/:path*",
                destination: `${origin}/api/rooms/:path*`,
              },
              {
                source: "/api/teams/:path*",
                destination: `${origin}/api/teams/:path*`,
              },
            ]
          : []),
      ],
      // Finished files in public/, made by site/build.mjs.
      afterFiles: [
        { source: "/welcome", destination: "/welcome.html" },
        { source: "/manual", destination: "/manual.html" },
      ],
    };
  },
};

export default nextConfig;
