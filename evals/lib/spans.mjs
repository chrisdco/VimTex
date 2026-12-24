/**
 * A place in a note. Written in a case as one of:
 *   "text"                      the text itself (must appear once)
 *   { after: "x", text: "y" }   the first "y" after "x" (when "y" repeats)
 *   { after: "x" }              the empty spot right after "x"
 * Returns [from, to].
 */
export function findSpan(note, place) {
  const once = (text) => {
    const at = note.indexOf(text);
    if (at === -1) throw new Error(`not in the note: ${JSON.stringify(text)}`);
    if (note.indexOf(text, at + 1) !== -1) {
      throw new Error(`more than once in the note: ${JSON.stringify(text)}`);
    }
    return at;
  };
  if (typeof place === "string") {
    const at = once(place);
    return [at, at + place.length];
  }
  const start = once(place.after) + place.after.length;
  if (place.text === undefined) return [start, start];
  const at = note.indexOf(place.text, start);
  if (at === -1) throw new Error(`not in the note: ${JSON.stringify(place.text)}`);
  return [at, at + place.text.length];
}

/**
 * Checks that only the allowed places changed.
 * Returns what now stands in each of them, or null when something else moved.
 */
export function changedParts(before, after, places) {
  const spans = places.map((place) => findSpan(before, place));
  const order = spans.map((_, i) => i).sort((a, b) => spans[a][0] - spans[b][0]);
  const parts = [];
  let read = 0;
  let fixedFrom = 0;
  let previous = null;
  for (const index of order) {
    const [from, to] = spans[index];
    const fixed = before.slice(fixedFrom, from);
    const at = previous === null ? (after.startsWith(fixed) ? 0 : -1) : after.indexOf(fixed, read);
    if (at === -1) return null;
    if (previous !== null) parts[previous] = after.slice(read, at);
    read = at + fixed.length;
    fixedFrom = to;
    previous = index;
  }
  const tail = before.slice(fixedFrom);
  const tailAt = after.length - tail.length;
  if (tailAt < read || !after.endsWith(tail)) return null;
  if (previous !== null) parts[previous] = after.slice(read, tailAt);
  else if (before !== after) return null;
  return parts;
}
