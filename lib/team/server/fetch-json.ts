/** Reads JSON from an address a team admin typed in, without becoming a way into our network. */
import type { TeamContext } from "./types.ts";

const TIMEOUT_MS = 8000;
const MAX_BYTES = 256 * 1024;
/** Names that only mean something inside a network. */
const INSIDE = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa)$/;

export const splitList = (value: string | undefined): string[] =>
  (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** The address, if it is https at a public name on the usual port, or one the operator trusts. */
export function publicAddress(ctx: TeamContext, value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 500 || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.username || url.password || url.hash) return null;
  if (!/^https?:$/.test(url.protocol)) return null;
  if (ctx.web.trusted.includes(url.host)) return url;
  // URL has already turned forms such as 0x7f.1 into plain numbers.
  const host = url.hostname.replace(/\.$/, "");
  const isNumber = host.startsWith("[") || /^[\d.]+$/.test(host);
  const ok = url.protocol === "https:" && !url.port && !isNumber && host.includes(".") && !INSIDE.test(host);
  return ok ? url : null;
}

/**
 * Null when the address is not allowed, does not answer in time, redirects,
 * fails, or sends too much. Redirects are not followed: they could lead inside.
 */
export async function fetchJson(
  ctx: TeamContext,
  address: unknown,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Record<string, unknown> | null> {
  const url = publicAddress(ctx, address);
  if (!url) return null;
  try {
    const res = await ctx.web.fetch(url.href, {
      ...init,
      headers: { accept: "application/json", ...init.headers },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      return null;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (let size = 0; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const json: unknown = JSON.parse(text + decoder.decode());
    return json && typeof json === "object" && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
