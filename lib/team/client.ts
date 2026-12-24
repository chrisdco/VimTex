import { TEAM_API, TEAM_HEADER, teamPath } from "@/lib/team/contract";

export class TeamRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Calls the team API. Pass a team id and a path such as "/rooms". */
export async function teamFetch<T>(
  teamId: string | null,
  path = "",
  init: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: object;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const res = await fetch(teamId ? teamPath(teamId, path) : TEAM_API, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    signal: init.signal,
    headers: { [TEAM_HEADER]: "1", ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  const value = (await res.json().catch(() => null)) as
    | (T & { error?: string; requestId?: string })
    | null;
  if (!res.ok || !value) {
    const message = value?.error ?? "The team service did not answer.";
    // Whoever runs the server finds the matching log line with this.
    const quote = res.status >= 500 && value?.requestId ? ` Reference: ${value.requestId}.` : "";
    throw new TeamRequestError(res.status, message + quote);
  }
  return value;
}

/** Teams this browser has joined. Only names and ids; the session is a cookie. */
export type SavedTeam = { id: string; name: string };
const KEY = "vimtex:teams";

export function savedTeams(): SavedTeam[] {
  if (typeof window === "undefined") return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value)
      ? value.filter((t): t is SavedTeam => typeof t?.id === "string" && typeof t?.name === "string")
      : [];
  } catch {
    return [];
  }
}

/** Whether this browser has been in the team, so its person may come back as a member. */
export function knowsTeam(id: string): boolean {
  return savedTeams().some((team) => team.id === id);
}

function write(teams: SavedTeam[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(teams));
  } catch {
    // Private browsing: the team still works, it just isn't listed next time.
  }
}

export function rememberTeam(team: SavedTeam): void {
  write([{ id: team.id, name: team.name }, ...savedTeams().filter((t) => t.id !== team.id)]);
}

export function forgetTeam(id: string): void {
  write(savedTeams().filter((t) => t.id !== id));
}
