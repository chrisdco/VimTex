/** On our own machine a public-looking name can lead into our own network, so Node looks first. */
import { lookup } from "node:dns/promises";
import { isPublicAddress } from "./outbound-node.ts";
import type { Web } from "./types.ts";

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
        if (!found.every((a) => isPublicAddress(a.address))) throw new Error("Not a public address.");
      }
      return fetch(url, init);
    },
  };
}
