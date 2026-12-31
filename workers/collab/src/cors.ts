const DEFAULT_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3001",
];

/**
 * A browser sends `https://site.app`: no path, no trailing slash, lower case.
 * People paste what the address bar shows, so reduce theirs to the same form.
 */
function toOrigin(entry: string): string {
  const value = entry.trim().replace(/^["']|["']$/g, "");
  if (!value) return "";
  try {
    const { origin } = new URL(value.includes("://") ? value : `https://${value}`);
    return origin === "null" ? value : origin;
  } catch {
    return value;
  }
}

/** Only what was set for this deployment; empty until someone sets it. */
export function configuredOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS?.split(",") ?? []).map(toOrigin).filter(Boolean);
}

export function allowedOrigins(env: Env): string[] {
  const extra = configuredOrigins(env);
  return extra.length > 0 ? extra : DEFAULT_ORIGINS;
}

export function originAllowed(origin: string | null, env: Env): boolean {
  if (!origin) return true;
  return allowedOrigins(env).includes(origin);
}

export function corsHeaders(env: Env, origin: string | null): HeadersInit {
  const allow = origin && originAllowed(origin, env) ? origin : allowedOrigins(env)[0]!;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers":
      "content-type,x-vimtex-edit,x-vimtex-view,x-vimtex-auth,x-vimtex-pass,x-vimtex-owner",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function json(
  env: Env,
  request: Request,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...corsHeaders(env, request.headers.get("Origin")),
    },
  });
}
