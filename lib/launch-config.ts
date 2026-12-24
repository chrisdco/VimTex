/**
 * Reads the settings that join the site (Vercel) to the room server
 * (Cloudflare Worker). Used while building; no secrets pass through here.
 */

type Env = Record<string, string | undefined>;

/** `https://host`, from whatever was pasted: spaces, quotes, a path, wss://. */
function cleanOrigin(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/^["']|["']$/g, "");
  if (!value) return null;
  const web = value.replace(/^ws(s?):\/\//i, "http$1://");
  try {
    const url = new URL(/^https?:\/\//i.test(web) ? web : `https://${web}`);
    return url.origin;
  } catch {
    return null;
  }
}

/** Where /api/rooms/* is forwarded. Null: this server answers it itself. */
export function roomServiceOrigin(env: Env): string | null {
  return cleanOrigin(env.ROOM_SERVICE_ORIGIN);
}

/** Where browsers open the live connection. Null: the page's own host. */
export function collabWsUrl(env: Env): string | null {
  const origin =
    cleanOrigin(env.NEXT_PUBLIC_COLLAB_WS_URL) ?? roomServiceOrigin(env);
  return origin ? origin.replace(/^http/, "ws") : null;
}

/** Address used in link previews. */
export function siteUrl(env: Env): string {
  const own = cleanOrigin(env.NEXT_PUBLIC_APP_URL);
  if (own) return own;
  // The per-deployment VERCEL_URL can sit behind a login, which would leave
  // shared links without a picture, so production uses its public address.
  const host =
    env.VERCEL_ENV === "production"
      ? env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL
      : env.VERCEL_URL;
  return host ? `https://${host}` : "http://127.0.0.1:3001";
}

/**
 * What would make a public deploy open but useless, in words for the build
 * log. Only checks Vercel production: rooms can't live on Vercel, so without
 * the Worker address nobody could write anything.
 */
export function checkDeployEnv(env: Env): string | null {
  if (!env.VERCEL || env.VERCEL_ENV !== "production") return null;
  const fix =
    "Set it in Vercel: Project > Settings > Environment Variables, then redeploy. See LAUNCH.md.";
  if (!env.ROOM_SERVICE_ORIGIN?.trim()) {
    return `ROOM_SERVICE_ORIGIN is missing. It is the address wrangler printed when you deployed the Worker, like https://vimtex-collab.your-name.workers.dev. ${fix}`;
  }
  const rooms = roomServiceOrigin(env);
  if (!rooms?.startsWith("https://") || !new URL(rooms).hostname.includes(".")) {
    return `ROOM_SERVICE_ORIGIN is not a public https:// address. Use the one wrangler printed, like https://vimtex-collab.your-name.workers.dev. ${fix}`;
  }
  const ws = collabWsUrl(env);
  if (ws !== rooms.replace(/^http/, "ws")) {
    return `NEXT_PUBLIC_COLLAB_WS_URL and ROOM_SERVICE_ORIGIN point at different servers, so notes would be made in one place and opened in another. Delete NEXT_PUBLIC_COLLAB_WS_URL: it is worked out for you. ${fix}`;
  }
  return null;
}
