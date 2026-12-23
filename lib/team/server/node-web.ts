/** On our own machine a public-looking name can lead into our own network, so Node looks first. */
import { lookup } from "node:dns/promises";
import { BlockList, isIPv4 } from "node:net";
import type { Web } from "./types.ts";

const insideV4 = new BlockList();
for (const range of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "224.0.0.0/3",
]) {
  const [net, bits] = range.split("/");
  insideV4.addSubnet(net!, Number(bits), "ipv4");
}
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
// Parts of 2000::/3 that can carry a private IPv4 address.
const carriesV4 = new BlockList();
carriesV4.addSubnet("2001::", 32, "ipv6");
carriesV4.addSubnet("2002::", 16, "ipv6");

export function isPublicIp(ip: string): boolean {
  if (isIPv4(ip)) return !insideV4.check(ip, "ipv4");
  return publicV6.check(ip, "ipv6") && !carriesV4.check(ip, "ipv6");
}

/**
 * A name could change its answer between this look-up and the connection. That
 * gains nothing: the address is https, and a machine inside our network has no
 * certificate for the outside name, so the connection fails before we send anything.
 */
export function nodeWeb(trusted: string[]): Web {
  return {
    trusted,
    async fetch(url, init) {
      const { host, hostname } = new URL(url);
      if (!trusted.includes(host)) {
        const found = await lookup(hostname, { all: true });
        if (!found.every((a) => isPublicIp(a.address))) throw new Error("Not a public address.");
      }
      return fetch(url, init);
    },
  };
}
