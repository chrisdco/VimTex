/** Messages to addresses people type in. The checks here are the same on both hosts. */
import { TeamError } from "./http.ts";

export const POST_TIMEOUT_MS = 10_000;
/** The error code when a name turns out to lead into a private network. */
export const PRIVATE_ADDRESS = "PRIVATE_ADDRESS";

/** Names that only mean something inside a network. */
export const INSIDE = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa)$/;

/**
 * A public https address, or an error that says why not. IP addresses are
 * refused as a whole: `URL` has already turned forms such as 0x7f.1 into one.
 */
export function publicUrl(value: unknown, local: boolean): URL {
  let url: URL;
  try {
    url = new URL(String(value));
  } catch {
    throw new TeamError(400, "That is not a web address.");
  }
  if (url.username || url.password) {
    throw new TeamError(400, "Leave the name and password out of the address.");
  }
  if (local && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) return url;
  if (url.protocol !== "https:") throw new TeamError(400, "The address must start with https://.");
  const host = url.hostname.replace(/\.$/, "");
  const isIp = host.startsWith("[") || /^[\d.]+$/.test(host);
  if (isIp || !host.includes(".") || INSIDE.test(host)) {
    throw new TeamError(400, "Use a public name such as hooks.example.com, not an address inside a network.");
  }
  return url;
}

/** For a host that can only fetch. It can't see which address a name leads to. */
export async function postWithFetch(
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<number> {
  const res = await fetch(url, {
    method: "POST",
    headers,
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(POST_TIMEOUT_MS),
  });
  // The answer is never read, so a webhook can't be used to look at another page.
  await res.body?.cancel();
  return res.status;
}
