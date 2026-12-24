import * as Y from "yjs";

/**
 * Ties a comment to a piece of the note.
 *
 * An anchor names the first and last commented character by their Yjs ids, so
 * edits around and inside them need no bookkeeping. Once every commented
 * character is deleted the ids are dead for good: undo, paste and restoring a
 * version all insert new characters. So the anchor also keeps the words, and a
 * little of what stood on either side, to find the text when it comes back.
 */

export const MAX_QUOTE = 2_000;
const CONTEXT = 32;
/** This much matching text on the sides is enough to know the place again. */
const ENOUGH_CONTEXT = 8;
/** Words this long are known again without their surroundings. */
const LONG_QUOTE = 20;

type ItemId = readonly [client: number, clock: number];

export type Anchor = {
  first: ItemId;
  last: ItemId;
  quote: string;
  before: string;
  after: string;
};

export type Range = { from: number; to: number };

/** Null when there is nothing to tie to. */
export function anchorAt(ytext: Y.Text, from: number, to: number): Anchor | null {
  const text = ytext.toString();
  if (from < 0 || to > text.length || to <= from) return null;
  const first = Y.createRelativePositionFromTypeIndex(ytext, from, 0).item;
  const last = Y.createRelativePositionFromTypeIndex(ytext, to, -1).item;
  if (!first || !last) return null;
  return {
    first: [first.client, first.clock],
    last: [last.client, last.clock],
    ...wordsAt(text, { from, to }),
  };
}

export function wordsAt(
  text: string,
  { from, to }: Range,
): Pick<Anchor, "quote" | "before" | "after"> {
  return {
    quote: text.slice(from, Math.min(to, from + MAX_QUOTE)),
    before: text.slice(Math.max(0, from - CONTEXT), from),
    after: text.slice(to, to + CONTEXT),
  };
}

function indexOf(
  ytext: Y.Text,
  [client, clock]: ItemId,
  assoc: number,
  followUndo: boolean,
): number | null {
  try {
    const place = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromJSON({ item: { client, clock }, assoc }),
      ytext.doc!,
      followUndo,
    );
    // The id could belong to something else in the document, such as chat.
    return place?.type === ytext ? place.index : null;
  } catch {
    return null;
  }
}

/**
 * Where the commented characters are now; null when none are left.
 * `followUndo` also finds characters this browser brought back with undo. Only
 * this browser knows about those, so others need a new anchor to see them.
 */
export function rangeOf(
  ytext: Y.Text,
  anchor: Anchor,
  followUndo = false,
): Range | null {
  const from = indexOf(ytext, anchor.first, 0, followUndo);
  const to = indexOf(ytext, anchor.last, -1, followUndo);
  return from !== null && to !== null && to > from ? { from, to } : null;
}

function sharedEnd(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a.at(-1 - n) === b.at(-1 - n)) n += 1;
  return n;
}

function sharedStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

const opensLine = (before: string) => before === "" || before.endsWith("\n");
const closesLine = (after: string) => after === "" || after.startsWith("\n");

/**
 * Find lost words in the text again. A short comment on "x" must not jump to
 * another "x", so it needs the same surroundings, or to be the only such
 * passage. When two places fit equally well there is no answer.
 */
export function findWords(
  text: string,
  words: Pick<Anchor, "quote" | "before" | "after">,
): Range | null {
  const { quote, before, after } = words;
  if (!quote.trim()) return null;
  const wholeLine = opensLine(before) && closesLine(after);
  const places: { from: number; score: number; line: boolean }[] = [];
  for (
    let from = text.indexOf(quote);
    from !== -1 && places.length < 200;
    from = text.indexOf(quote, from + 1)
  ) {
    const here = wordsAt(text, { from, to: from + quote.length });
    places.push({
      from,
      score: sharedEnd(before, here.before) + sharedStart(after, here.after),
      line: opensLine(here.before) && closesLine(here.after),
    });
  }
  places.sort((a, b) => b.score - a.score);
  const [best, next] = places;
  if (!best) return null;
  const sameSurroundings =
    best.score > (next?.score ?? -1) &&
    best.score >= Math.min(ENOUGH_CONTEXT, before.length + after.length);
  const onlyOne =
    !next &&
    (quote.length >= LONG_QUOTE ||
      (wholeLine && best.line && quote.trim().length >= 3));
  return sameSurroundings || onlyOne
    ? { from: best.from, to: best.from + quote.length }
    : null;
}
