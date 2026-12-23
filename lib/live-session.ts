import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import {
  EMPTY_LIVE,
  LIVE_FIELD,
  givesWay,
  offsetOf,
  placeAt,
  readLive,
  resolveLeader,
  writeLive,
  type LiveState,
  type Place,
} from "./live-follow.ts";

/** At most this often does a moving reader tell the room. */
export const PLACE_THROTTLE_MS = 150;
/** Someone who drops off this briefly is waited for. */
export const LEAVE_GRACE_MS = 4_000;
export const POINT_MS = 5_000;
/** An unanswered invitation puts itself away. */
export const INVITE_MS = 20_000;
/** After "Not now", further invitations from that person stay quiet. */
export const INVITE_QUIET_MS = 60_000;
/** A peer cannot flash rings faster than this. */
const POINT_GAP_MS = 300;
const MAX_POINTERS = 6;

export type LivePerson = { id: number; name: string; color: string };

export type LivePointer = LivePerson & {
  /** Offset in the note, or null if it is not in this copy yet. */
  offset: number | null;
  n: number;
  self: boolean;
};

export type LiveSnapshot = {
  /** `away`: they dropped off and are being waited for. */
  following: (LivePerson & { away: boolean; via: string | null }) | null;
  presenting: boolean;
  /** Everyone whose client says it follows this one. */
  followers: readonly number[];
  others: number;
  /** Other people presenting now, whether or not their invitation is shown. */
  presenters: readonly number[];
  invite: LivePerson | null;
  pointers: readonly LivePointer[];
  /** This person is choosing an equation to point at. */
  pointMode: boolean;
};

export const EMPTY_SNAPSHOT: LiveSnapshot = {
  following: null,
  presenting: false,
  followers: [],
  others: 0,
  presenters: [],
  invite: null,
  pointers: [],
  pointMode: false,
};

export type LiveSessionOptions = {
  awareness: Awareness;
  ytext: Y.Text;
  /** False while this browser itself is offline; nobody "left" then. */
  isConnected?: () => boolean;
};

type Timer = ReturnType<typeof setTimeout>;

function readPerson(id: number, state: unknown): LivePerson | null {
  const user = (state as { user?: { name?: unknown; color?: unknown } } | null)
    ?.user;
  if (!user || typeof user.name !== "string" || !user.name.trim()) return null;
  return {
    id,
    name: user.name.trim().slice(0, 32),
    color:
      typeof user.color === "string" && /^#[0-9a-f]{3,8}$/i.test(user.color)
        ? user.color
        : "#a0c3ec",
  };
}

/** One browser's side of follow, present and point in one room. */
export class LiveSession {
  private readonly awareness: Awareness;
  private readonly ytext: Y.Text;
  private readonly isConnected: () => boolean;
  private readonly self: number;

  private mine: LiveState = EMPTY_LIVE;
  private place: Place | null = null;
  /** Starts from the clock so a reloaded tab does not repeat itself. */
  private counter = Date.now() % 2 ** 31;
  private sent = "null";
  private lastPlaceAt = 0;
  private placeTimer: Timer | null = null;

  private target: { person: LivePerson; invited: number | null } | null = null;
  private leader: number | null = null;
  private leaveTimer: Timer | null = null;

  private readonly invites = new Map<
    number,
    { key: number; hidden: boolean; quietUntil: number; timer: Timer | null }
  >();
  private readonly points = new Map<
    number,
    { n: number; shownAt: number; place: Place; timer: Timer | null }
  >();
  private pointMode = false;
  private pointTimer: Timer | null = null;

  private snapshot: LiveSnapshot = EMPTY_SNAPSHOT;
  private snapshotKey = "";
  private readonly listeners = new Set<() => void>();
  private readonly moveListeners = new Set<() => void>();
  private readonly noticeListeners = new Set<(text: string) => void>();

  constructor({ awareness, ytext, isConnected }: LiveSessionOptions) {
    this.awareness = awareness;
    this.ytext = ytext;
    this.isConnected = isConnected ?? (() => true);
    this.self = awareness.clientID;
    awareness.on("change", this.update);
    awareness.on("destroy", this.destroy);
    this.update();
  }

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  readonly getSnapshot = (): LiveSnapshot => this.snapshot;

  /** Fires when the place to show may have changed. */
  onMove(fn: () => void): () => void {
    this.moveListeners.add(fn);
    return () => this.moveListeners.delete(fn);
  }

  /** Things the person should be told, such as "Ada left". */
  onNotice(fn: (text: string) => void): () => void {
    this.noticeListeners.add(fn);
    return () => this.noticeListeners.delete(fn);
  }

  /** Where the followed person is in this copy of the note, if known. */
  getTarget(): { offset: number; kind: Place["kind"] } | null {
    if (this.leader === null) return null;
    const { at } = readLive(this.awareness.getStates().get(this.leader));
    if (!at) return null;
    const offset = offsetOf(this.ytext, at);
    return offset === null ? null : { offset, kind: at.kind };
  }

  /* ---- What this person does ---- */

  follow(id: number): void {
    const states = this.awareness.getStates();
    const person = readPerson(id, states.get(id));
    if (!person || id === this.self) return;
    if (resolveLeader(this.self, id, this.followOf).circle) {
      this.notice(`${person.name} is following you, so you can't follow them.`);
      return;
    }
    this.clearLeaveTimer();
    this.target = { person, invited: null };
    this.mine = { ...this.mine, follow: id, present: null };
    this.send();
    this.update();
  }

  acceptInvite(): void {
    const invite = this.snapshot.invite;
    if (!invite) return;
    this.follow(invite.id);
    if (this.target?.person.id === invite.id) {
      this.target.invited = this.invites.get(invite.id)?.key ?? null;
    }
    this.update();
  }

  dismissInvite(): void {
    const entry = this.invites.get(this.snapshot.invite?.id ?? -1);
    if (!entry) return;
    entry.hidden = true;
    entry.quietUntil = Date.now() + INVITE_QUIET_MS;
    this.update();
  }

  /** Stop following. Safe to call on every key press. */
  stopFollowing(): void {
    if (!this.target) return;
    this.clearLeaveTimer();
    this.target = null;
    this.leader = null;
    this.mine = { ...this.mine, follow: null };
    this.send();
    this.update();
  }

  startPresenting(): void {
    this.stopFollowing();
    const present = this.nextNumber();
    this.mine = { ...this.mine, present };
    this.send();
    this.update();
  }

  stopPresenting(): void {
    if (this.mine.present === null) return;
    this.mine = { ...this.mine, present: null };
    this.send();
    this.update();
  }

  setPointMode(on: boolean): void {
    this.pointMode = on;
    this.update();
  }

  point(offset: number): void {
    const at = placeAt(this.ytext, offset, "caret");
    const n = this.nextNumber();
    this.place = at;
    this.mine = { ...this.mine, point: { at, n } };
    this.send();
    this.update();
    if (this.pointTimer) clearTimeout(this.pointTimer);
    this.pointTimer = setTimeout(() => {
      this.mine = { ...this.mine, point: null };
      this.send();
      this.update();
    }, POINT_MS);
  }

  /** This person moved. Only sent while someone is watching. */
  setPlace(offset: number, kind: Place["kind"]): void {
    this.place = placeAt(this.ytext, offset, kind);
    if (this.placeTimer || !this.isWatched()) return;
    const wait = this.lastPlaceAt + PLACE_THROTTLE_MS - Date.now();
    if (wait <= 0) {
      this.send();
      return;
    }
    this.placeTimer = setTimeout(() => {
      this.placeTimer = null;
      this.send();
    }, wait);
  }

  readonly destroy = (): void => {
    this.awareness.off("change", this.update);
    this.awareness.off("destroy", this.destroy);
    this.clearLeaveTimer();
    if (this.placeTimer) clearTimeout(this.placeTimer);
    if (this.pointTimer) clearTimeout(this.pointTimer);
    for (const { timer } of this.invites.values()) if (timer) clearTimeout(timer);
    for (const { timer } of this.points.values()) if (timer) clearTimeout(timer);
    this.invites.clear();
    this.points.clear();
  };

  /* ---- Inside ---- */

  private readonly followOf = (id: number): number | null => {
    const state = this.awareness.getStates().get(id);
    return state ? readLive(state).follow : null;
  };

  private nextNumber(): number {
    this.counter += 1;
    return this.counter;
  }

  private isWatched(): boolean {
    return this.snapshot.followers.length > 0 || this.mine.present !== null;
  }

  private send(): void {
    this.lastPlaceAt = Date.now();
    const out = writeLive({
      ...this.mine,
      at: this.isWatched() ? this.place : null,
    });
    const key = JSON.stringify(out);
    if (key === this.sent) return;
    this.sent = key;
    this.awareness.setLocalStateField(LIVE_FIELD, out);
  }

  private notice(text: string): void {
    for (const fn of this.noticeListeners) fn(text);
  }

  private clearLeaveTimer(): void {
    if (this.leaveTimer) clearTimeout(this.leaveTimer);
    this.leaveTimer = null;
  }

  private readonly onLeaveTimer = (): void => {
    this.leaveTimer = null;
    if (!this.target) return;
    if (!this.isConnected()) {
      // We are the one offline. Keep waiting until the room is back.
      this.leaveTimer = setTimeout(this.onLeaveTimer, LEAVE_GRACE_MS);
      return;
    }
    const { name } = this.target.person;
    this.stopFollowing();
    this.notice(`${name} left, so you stopped following.`);
  };

  private readonly update = (): void => {
    const states = this.awareness.getStates();
    const people = new Map<number, { person: LivePerson; live: LiveState }>();
    states.forEach((state, id) => {
      if (id === this.self) return;
      const person = readPerson(id, state);
      if (person) people.set(id, { person, live: readLive(state) });
    });

    this.checkFollowing(people);
    this.checkInvites(people);
    this.checkPoints(people);

    const followers = [...people.values()]
      .filter(({ live }) => live.follow === this.self)
      .map(({ person }) => person.id);
    const newFollower = followers.some(
      (id) => !this.snapshot.followers.includes(id),
    );
    const shown = [...this.invites].find(([id, entry]) => {
      return !entry.hidden && people.has(id);
    });
    const target = this.target?.person ?? null;
    const via =
      this.leader !== null && this.leader !== target?.id
        ? (people.get(this.leader)?.person.name ?? null)
        : null;

    this.emit({
      following: target
        ? { ...target, away: !people.has(target.id), via }
        : null,
      presenting: this.mine.present !== null,
      followers,
      others: people.size,
      presenters: [...people.values()]
        .filter(({ live }) => live.present !== null)
        .map(({ person }) => person.id),
      invite: shown ? people.get(shown[0])!.person : null,
      pointers: this.pointerList(people),
      pointMode: this.pointMode,
    });

    // A new follower needs to know where we are now, not at our next move.
    if (newFollower) this.send();
    if (this.target) for (const fn of this.moveListeners) fn();
  };

  private checkFollowing(
    people: Map<number, { person: LivePerson; live: LiveState }>,
  ): void {
    if (!this.target) return;
    const found = people.get(this.target.person.id);
    if (!found) {
      this.leader = null;
      this.leaveTimer ??= setTimeout(this.onLeaveTimer, LEAVE_GRACE_MS);
      return;
    }
    this.clearLeaveTimer();
    this.target.person = found.person;
    const { name } = found.person;

    if (
      this.target.invited !== null &&
      found.live.present !== this.target.invited
    ) {
      if (found.live.present === null) {
        this.dropTarget();
        this.notice(`${name} finished presenting.`);
        return;
      }
      this.target.invited = found.live.present;
    }

    const { leader, circle } = resolveLeader(
      this.self,
      found.person.id,
      this.followOf,
    );
    if (circle && givesWay(this.self, circle)) {
      this.dropTarget();
      this.notice(`${name} started following you, so you stopped following.`);
      return;
    }
    this.leader = people.has(leader) ? leader : found.person.id;
  }

  private dropTarget(): void {
    this.target = null;
    this.leader = null;
    this.mine = { ...this.mine, follow: null };
    // Not from inside an awareness event: let the other listeners finish.
    queueMicrotask(() => this.send());
  }

  private checkInvites(
    people: Map<number, { person: LivePerson; live: LiveState }>,
  ): void {
    for (const [id, { live }] of people) {
      const entry = this.invites.get(id);
      if (live.present === null) {
        if (entry) entry.hidden = true;
        continue;
      }
      if (entry && entry.key === live.present) {
        if (this.target?.person.id === id) entry.hidden = true;
        continue;
      }
      if (entry?.timer) clearTimeout(entry.timer);
      const quietUntil = entry?.quietUntil ?? 0;
      const next = {
        key: live.present,
        hidden:
          Date.now() < quietUntil ||
          this.target?.person.id === id ||
          this.mine.present !== null,
        quietUntil,
        timer: null as Timer | null,
      };
      if (!next.hidden) {
        next.timer = setTimeout(() => {
          next.hidden = true;
          this.update();
        }, INVITE_MS);
      }
      this.invites.set(id, next);
    }
  }

  private checkPoints(
    people: Map<number, { person: LivePerson; live: LiveState }>,
  ): void {
    const all: Array<[number, LiveState["point"]]> = [
      [this.self, this.mine.point],
      ...[...people].map(
        ([id, { live }]) => [id, live.point] as [number, LiveState["point"]],
      ),
    ];
    const now = Date.now();
    for (const [id, point] of all) {
      const known = this.points.get(id);
      if (!point || known?.n === point.n) continue;
      if (known && now - known.shownAt < POINT_GAP_MS) continue;
      if (known?.timer) clearTimeout(known.timer);
      const entry = {
        n: point.n,
        shownAt: now,
        place: point.at,
        timer: null as Timer | null,
      };
      entry.timer = setTimeout(() => {
        entry.timer = null;
        this.update();
      }, POINT_MS);
      this.points.set(id, entry);
    }
  }

  private pointerList(
    people: Map<number, { person: LivePerson; live: LiveState }>,
  ): LivePointer[] {
    const list: LivePointer[] = [];
    for (const [id, entry] of this.points) {
      if (!entry.timer) continue;
      const person =
        id === this.self
          ? readPerson(id, this.awareness.getLocalState())
          : people.get(id)?.person;
      if (!person) continue;
      list.push({
        ...person,
        offset: offsetOf(this.ytext, entry.place),
        n: entry.n,
        self: id === this.self,
      });
    }
    return list.slice(-MAX_POINTERS);
  }

  /** Awareness changes on every caret move; only tell React about real news. */
  private emit(next: LiveSnapshot): void {
    const key = JSON.stringify(next);
    if (key === this.snapshotKey) return;
    this.snapshotKey = key;
    this.snapshot = next;
    for (const fn of this.listeners) fn();
  }
}
