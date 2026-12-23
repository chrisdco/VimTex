import * as Y from "yjs";

/**
 * Follow, present and point: the rules, with no DOM and no network.
 *
 * Each browser announces one small `live` object through Yjs awareness, next
 * to `user` and `typing`. Nothing here writes to the shared text, so nothing
 * lands in the note or in anyone's undo history.
 *
 * Everything read from a peer goes through `readLive`, which keeps only small
 * integers. A peer can therefore move a follower's scroll position and draw a
 * ring round one of the reader's own equations, and nothing else.
 */

export const LIVE_FIELD = "live";

/** A spot in the note that survives other people's edits: a Yjs item id. */
export type Place = {
  /** Null means the end of the note. */
  item: readonly [client: number, clock: number] | null;
  /** The caret line must be visible; a scrolled line keeps its height. */
  kind: "caret" | "scroll";
};

export type LiveState = {
  at: Place | null;
  /** Client id this person follows. */
  follow: number | null;
  /** Changes with every new invitation. */
  present: number | null;
  /** `n` changes every time, so pointing twice at one equation shows twice. */
  point: { at: Place; n: number } | null;
};

export const EMPTY_LIVE: LiveState = {
  at: null,
  follow: null,
  present: null,
  point: null,
};

function isId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function readPlace(raw: unknown): Place | null {
  if (!raw || typeof raw !== "object") return null;
  const { i, k } = raw as { i?: unknown; k?: unknown };
  const kind = k === 1 ? "caret" : "scroll";
  if (i === null) return { item: null, kind };
  if (!Array.isArray(i) || i.length !== 2 || !isId(i[0]) || !isId(i[1])) {
    return null;
  }
  return { item: [i[0], i[1]], kind };
}

/** Rebuild a peer's `live` field from checked parts; anything odd is dropped. */
export function readLive(state: unknown): LiveState {
  const raw = (state as Record<string, unknown> | null | undefined)?.[
    LIVE_FIELD
  ];
  if (!raw || typeof raw !== "object") return EMPTY_LIVE;
  const { at, f, p, pt } = raw as Record<string, unknown>;
  const pointAt = readPlace(pt);
  const n = (pt as { n?: unknown } | null | undefined)?.n;
  return {
    at: readPlace(at),
    follow: isId(f) ? f : null,
    present: isId(p) ? p : null,
    point: pointAt && isId(n) ? { at: pointAt, n } : null,
  };
}

function writePlace(place: Place) {
  return { i: place.item, k: place.kind === "caret" ? 1 : 0 };
}

/** Wire form with empty parts left out; null when there is nothing to say. */
export function writeLive(live: LiveState): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (live.at) out.at = writePlace(live.at);
  if (live.follow !== null) out.f = live.follow;
  if (live.present !== null) out.p = live.present;
  if (live.point) out.pt = { ...writePlace(live.point.at), n: live.point.n };
  return Object.keys(out).length > 0 ? out : null;
}

export function placeAt(
  ytext: Y.Text,
  offset: number,
  kind: Place["kind"],
): Place {
  const clamped = Math.max(0, Math.min(Math.floor(offset) || 0, ytext.length));
  const rel = Y.createRelativePositionFromTypeIndex(ytext, clamped);
  return {
    item: rel.item ? [rel.item.client, rel.item.clock] : null,
    kind,
  };
}

/**
 * Offset of a place in this copy of the note. Null while the text it points at
 * has not arrived yet, or when the id belongs to something else (chat).
 */
export function offsetOf(ytext: Y.Text, place: Place): number | null {
  if (!place.item) return ytext.length;
  const doc = ytext.doc;
  if (!doc) return null;
  try {
    const abs = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromJSON({
        item: { client: place.item[0], clock: place.item[1] },
      }),
      doc,
    );
    return abs && abs.type === ytext ? abs.index : null;
  } catch {
    return null;
  }
}

/**
 * Whose place to show when `self` follows `target`. If the target follows
 * someone too, go to the person at the front. `circle` holds the members when
 * the chain comes back to `self`.
 */
export function resolveLeader(
  self: number,
  target: number,
  followOf: (id: number) => number | null,
): { leader: number; circle: number[] | null } {
  const seen: number[] = [];
  let current = target;
  for (;;) {
    if (current === self) return { leader: target, circle: [self, ...seen] };
    // A circle further along that does not include us: stay with our target.
    if (seen.includes(current)) return { leader: target, circle: null };
    seen.push(current);
    const next = followOf(current);
    if (next === null) return { leader: current, circle: null };
    current = next;
  }
}

/** Two people can press Follow at the same moment; exactly one gives way. */
export function givesWay(self: number, circle: readonly number[]): boolean {
  return self === Math.max(...circle);
}

/* ---- Lining up panes of different sizes ---- */

/**
 * The line someone is reading, as a height inside the scrolled content. It is
 * the top line at the top of a note, the bottom line at the bottom, and slides
 * between the two, so both ends of the note can be reached.
 */
export function readingHeight(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
): number {
  const max = scrollHeight - clientHeight;
  if (max <= 0) return 0;
  const top = Math.max(0, Math.min(scrollTop, max));
  return top + (top / max) * clientHeight;
}

/** The scroll position that puts `y` back on this pane's own reading line. */
export function scrollTopFor(
  y: number,
  kind: Place["kind"],
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  /** Height at the bottom of the pane hidden under the floating dock. */
  covered = 0,
): number {
  const max = Math.max(0, scrollHeight - clientHeight);
  if (max === 0) return 0;
  const open = clientHeight - covered;
  const wanted =
    kind === "scroll"
      ? (y * max) / scrollHeight
      : // Only move when the caret line is near an edge or out of view.
        Math.min(
          Math.max(scrollTop, y - open * 0.7),
          y - open * 0.15,
        );
  return Math.max(0, Math.min(wanted, max));
}

/** Matching spots in the source and the preview, in order. */
export type Landmark = { offset: number; y: number };

/** Read across from one side to the other, in a straight line between marks. */
export function interpolate(
  marks: readonly Landmark[],
  from: "offset" | "y",
  value: number,
): number {
  const to = from === "offset" ? "y" : "offset";
  if (marks.length === 0) return 0;
  let before = marks[0]!;
  if (value <= before[from]) return before[to];
  for (const mark of marks) {
    if (mark[from] >= value) {
      const span = mark[from] - before[from];
      const part = span > 0 ? (value - before[from]) / span : 0;
      return before[to] + part * (mark[to] - before[to]);
    }
    before = mark;
  }
  return before[to];
}
