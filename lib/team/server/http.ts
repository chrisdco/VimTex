import { randomBytes, createHash } from "node:crypto";
import { TEAM_COOKIE, teamPath } from "../contract.ts";
import type { TeamAction } from "../policy.ts";
import type { Actor, TeamRequest } from "./types.ts";

/** Thrown by a route to answer with a clear sentence and a status. */
export class TeamError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

/** A null body sends nothing at all. */
export type Reply = { status?: number; body?: unknown; headers?: Record<string, string | undefined> };

type Base = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: RegExp;
  /** API tokens may use this route, if they hold its scope. Without it they are refused. */
  tokens?: true;
};
/** `can` is checked before the handler runs. "member" means anyone signed in. */
export type Route = Base &
  (
    | { can: TeamAction | "member"; run(req: TeamRequest, actor: Actor): Reply | Promise<Reply> }
    | { can: "anyone"; run(req: TeamRequest): Reply | Promise<Reply> }
  );

export function newId(prefix: string): string {
  return prefix + randomBytes(10).toString("hex");
}

export function newSecret(): string {
  return randomBytes(24).toString("base64url");
}

/** Secrets are stored only as hashes. They are random, so plain SHA-256 is enough. */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** Browsers send Basic credentials by themselves, but never a bearer token. */
export function bearer(request: Request): string | null {
  return request.headers.get("authorization")?.match(/^Bearer +(\S+)$/i)?.[1] ?? null;
}

export function readCookie(request: Request, wanted = TEAM_COOKIE): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === wanted && value) return value;
  }
  return null;
}

/** The path keeps one team's session from being sent to another team. */
export function sessionCookie(
  request: Request,
  teamId: string,
  token: string,
  maxAgeMs: number,
  name = TEAM_COOKIE,
): string {
  const secure =
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  return [
    `${name}=${token}`,
    `Path=${teamPath(teamId)}`,
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function text(value: unknown, label: string, max: number): string {
  const clean =
    typeof value === "string"
      ? value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, "").trim()
      : "";
  if (!clean) throw new TeamError(400, `${label} is missing.`);
  if (clean.length > max) throw new TeamError(400, `${label} can be ${max} characters at most.`);
  return clean;
}

/** A short, safe name for a browser, for the list of signed-in devices. */
export function deviceName(request: Request): string {
  const ua = request.headers.get("user-agent") ?? "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}
