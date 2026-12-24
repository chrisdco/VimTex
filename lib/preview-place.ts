import type { NotePart } from "./render-note.ts";

/** Share of the pane kept clear above and below the part being written. */
const ABOVE = 0.12;
const BELOW = 0.25;

/**
 * The scroll position that shows `top`–`bottom`, moving as little as possible.
 * Further than a screen away it lands a third of the way down instead.
 */
export function scrollTopToShow(
  top: number,
  bottom: number,
  scrollTop: number,
  height: number,
  max: number,
): number {
  const highest = bottom - height * (1 - BELOW);
  const lowest = top - height * ABOVE;
  let wanted = scrollTop;
  if (wanted < highest) wanted = highest;
  // Its start wins when it is taller than the pane.
  if (wanted > lowest) wanted = lowest;
  if (Math.abs(wanted - scrollTop) > height) wanted = top - height / 3;
  return Math.max(0, Math.min(wanted, max));
}

/** The block showing `offset`, else the last one before it. */
export function partAt(parts: readonly NotePart[], offset: number): number {
  let low = 0;
  let high = parts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (parts[mid]!.from <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}
