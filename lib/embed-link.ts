/**
 * Embed links: `/embed?room=<id>&theme=auto|light|dark#view=<token>`.
 *
 * The view capability stays in the fragment, like every share link, so servers
 * and access logs never see it (docs/RFC-collab-persistence.md). Edit keys have
 * no place in an embed: they are never used, only reported so the page can
 * remove them from the address.
 */

import { isValidRoomId } from "./collab-contract.ts";

export const EMBED_THEMES = ["auto", "light", "dark"] as const;
export type EmbedTheme = (typeof EMBED_THEMES)[number];

export const EMBED_HEIGHTS = { small: 240, medium: 400, large: 640 } as const;
export type EmbedSize = keyof typeof EMBED_HEIGHTS;

export type EmbedTarget = {
  /** Null when the link has no usable room id or view token. */
  roomId: string | null;
  viewToken: string | null;
  theme: EmbedTheme;
  /** The address carried an edit key; it must be ignored and removed. */
  hadEditKey: boolean;
};

const VIEW_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export function normalizeEmbedTheme(value: unknown): EmbedTheme {
  return (EMBED_THEMES as readonly unknown[]).includes(value)
    ? (value as EmbedTheme)
    : "auto";
}

function hashParams(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
}

export function parseEmbedLink(href: string): EmbedTarget {
  const url = new URL(href);
  const hash = hashParams(url.hash);
  const room = url.searchParams.get("room")?.trim() ?? "";
  const view = hash.get("view")?.trim() ?? "";
  return {
    roomId: isValidRoomId(room) ? room : null,
    viewToken: VIEW_TOKEN_PATTERN.test(view) ? view : null,
    theme: normalizeEmbedTheme(url.searchParams.get("theme")),
    hadEditKey: url.searchParams.has("edit") || hash.has("edit"),
  };
}

/** The same address without any edit key. */
export function withoutEditKey(href: string): string {
  const url = new URL(href);
  url.searchParams.delete("edit");
  const hash = hashParams(url.hash);
  hash.delete("edit");
  url.hash = hash.toString();
  return url.toString();
}

export function buildEmbedUrl(
  origin: string,
  roomId: string,
  viewToken: string,
  theme: EmbedTheme = "auto",
): string {
  const url = new URL("/embed", origin);
  url.searchParams.set("room", roomId);
  if (theme !== "auto") url.searchParams.set("theme", theme);
  url.hash = new URLSearchParams({ view: viewToken }).toString();
  return url.toString();
}

/** Full-size, still view-only page for the "Open in VimTex" link. */
export function buildViewUrl(
  origin: string,
  roomId: string,
  viewToken: string,
): string {
  const url = new URL("/", origin);
  url.searchParams.set("room", roomId);
  url.hash = new URLSearchParams({ view: viewToken }).toString();
  return url.toString();
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function buildEmbedCode(url: string, height: number): string {
  return (
    `<iframe src="${escapeAttribute(url)}" title="VimTex note" ` +
    `width="100%" height="${Math.round(height)}" style="border:0" ` +
    `loading="lazy" referrerpolicy="no-referrer"></iframe>`
  );
}
