/**
 * What a page may load and talk to. The pages are static files, so their own
 * inline scripts can't carry a per-visit code, and 'unsafe-inline' stays. The
 * rest still limits what a script that slips into a note could do: load more
 * code, or send the note or an AI key to another server.
 */
export function contentPolicy(roomWsUrl: string | null, dev: boolean): string {
  const turnstile = "https://challenges.cloudflare.com";
  const rooms = roomWsUrl
    ? [roomWsUrl, roomWsUrl.replace(/^ws/, "http")]
    : // The page's own host. Older Safari does not count its sockets as 'self'.
      ["ws:", "wss:"];
  return [
    ["script-src", "'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", turnstile, ...(dev ? ["'unsafe-eval'"] : [])],
    ["connect-src", "'self'", "data:", "blob:", ...rooms, turnstile, ...(dev ? ["ws:"] : [])],
    ["img-src", "'self'", "data:", "blob:", "https://api.dicebear.com"],
    ["font-src", "'self'", "data:"],
    ["frame-src", turnstile],
    ["worker-src", "'self'", "blob:"],
    ["base-uri", "'self'"],
    ["object-src", "'none'"],
  ]
    .map((rule) => rule.join(" "))
    .join("; ");
}
