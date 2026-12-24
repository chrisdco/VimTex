import { PASS_HEADER, PASS_TTL_MS, type RoomPass } from "./contract.ts";

/**
 * How the editor gets into a team room. A pass lasts five minutes and is kept
 * in memory only: never in the address bar, never in storage. Everything that
 * talks to a room asks here for a pass, so nothing else needs to know that
 * passes run out.
 */

/** Why there is no pass. Only "unreachable" is worth trying again. */
export type PassProblem = "signed-out" | "no-access" | "unreachable";

/** Renew this long before the end, so a slow request still arrives in time. */
const SPARE_MS = 60_000;

export class TeamRoomPass {
  readonly teamId: string;
  readonly roomId: string;
  /** What the latest pass allows. */
  access: "view" | "edit" | null = null;
  /** The team knows this person as a guest. */
  guest = false;
  private readonly ask: () => Promise<RoomPass>;
  private value: string | null = null;
  private goodUntil = 0;
  private pending: Promise<string> | null = null;

  constructor(teamId: string, roomId: string, ask: () => Promise<RoomPass>) {
    this.teamId = teamId;
    this.roomId = roomId;
    this.ask = ask;
  }

  /** The pass in hand, or a new one if it is about to run out. */
  get(): Promise<string> {
    if (this.value && Date.now() < this.goodUntil) return Promise.resolve(this.value);
    return this.renew();
  }

  /** A new pass. Asking twice at once makes one request. */
  renew(): Promise<string> {
    this.pending ??= this.load().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async load(): Promise<string> {
    // Counted from this browser's clock, which may differ from the server's.
    const asked = Date.now();
    this.value = null;
    const { pass, access, guest } = await this.ask();
    this.value = pass;
    this.access = access;
    this.guest = guest;
    this.goodUntil = asked + PASS_TTL_MS - SPARE_MS;
    return pass;
  }
}

export function passProblem(error: unknown): PassProblem {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 401) return "signed-out";
  return status === 403 || status === 404 ? "no-access" : "unreachable";
}

const open = new Map<string, TeamRoomPass>();

/** Requests about this room carry this pass from now on; null goes back to links. */
export function setRoomPass(roomId: string, pass: TeamRoomPass | null): void {
  if (pass) open.set(roomId, pass);
  else open.delete(roomId);
}

/** The header for a room opened through a team, or null for a room opened by link. */
export async function passHeaders(roomId: string): Promise<Record<string, string> | null> {
  const pass = open.get(roomId);
  return pass ? { [PASS_HEADER]: await pass.get() } : null;
}
