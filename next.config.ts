import type { NextConfig } from "next";
import os from "node:os";
import { contentPolicy } from "./lib/content-policy";
import { checkDeployEnv, collabWsUrl, roomServiceOrigin } from "./lib/launch-config";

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

const roomOrigin = roomServiceOrigin(process.env);
const wsUrl = collabWsUrl(process.env);

const policy = contentPolicy(wsUrl, process.env.NODE_ENV === "development");

const deployProblem = checkDeployEnv(process.env);
if (deployProblem) throw new Error(`\n\nNot ready to deploy. ${deployProblem}\n`);

const nextConfig: NextConfig = {
  // The browser's live connection goes to the same Worker as the room API, so
  // one setting (ROOM_SERVICE_ORIGIN) is enough. Fixed at build time.
  env: wsUrl ? { NEXT_PUBLIC_COLLAB_WS_URL: wsUrl } : {},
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
            value: policy,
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
            value: `frame-ancestors 'none'; ${policy}`,
          },
        ],
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        // Room links get their own link-preview text while both pages stay
        // static: served from the CDN, no function call per visit.
        {
          source: "/",
          has: [{ type: "query" as const, key: "room" }],
          destination: "/shared",
        },
        ...(roomOrigin
          ? [
              {
                source: "/api/rooms/:path*",
                destination: `${roomOrigin}/api/rooms/:path*`,
              },
              {
                source: "/api/teams/:path*",
                destination: `${roomOrigin}/api/teams/:path*`,
              },
            ]
          : []),
      ],
    };
  },
};

export default nextConfig;
