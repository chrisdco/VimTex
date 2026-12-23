/** On our own machine a name can lead into our own network, so Node looks first. */
import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { POST_TIMEOUT_MS, PRIVATE_ADDRESS } from "./outbound.ts";
import type { Outbound } from "./types.ts";

const inside = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  inside.addSubnet(net, bits, "ipv4");
}
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
// Ranges inside 2000::/3 that carry an IPv4 address or are only for documents.
const oddV6 = new BlockList();
oddV6.addSubnet("2001::", 23, "ipv6");
oddV6.addSubnet("2001:db8::", 32, "ipv6");
oddV6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !inside.check(address, "ipv4");
  return family === 6 && publicV6.check(address, "ipv6") && !oddV6.check(address, "ipv6");
}

/**
 * Refuses a name when any of its addresses is not public. The connection uses
 * the addresses checked here, so the name can't change its mind in between.
 */
export const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) return done(err, "", 0);
    if (found.length === 0 || !found.every((a) => isPublicAddress(a.address))) {
      return done(Object.assign(new Error("not a public address"), { code: PRIVATE_ADDRESS }), "", 0);
    }
    if (options.all) return done(null, found);
    done(null, found[0]!.address, found[0]!.family);
  });
};

/** `publicUrl` has already refused http and literal addresses, except in development. */
export const postFromNode: Outbound["post"] = (url, headers, body) =>
  new Promise((resolve, reject) => {
    const local = isIP(new URL(url).hostname) !== 0 || new URL(url).hostname === "localhost";
    const request = (url.startsWith("https:") ? https : http).request(
      url,
      {
        method: "POST",
        headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
        signal: AbortSignal.timeout(POST_TIMEOUT_MS),
        ...(local ? {} : { lookup: publicLookup }),
      },
      (response) => {
        response.destroy();
        resolve(response.statusCode ?? 0);
      },
    );
    request.on("error", reject);
    request.end(body);
  });
