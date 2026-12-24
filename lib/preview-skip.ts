/**
 * Lets the browser leave out preview blocks far from the screen. A long note
 * draws thousands of small boxes for its maths, and every key would lay out,
 * paint and hit-test all of them.
 *
 * Each block keeps the height it was measured at, so nothing moves. Blocks on
 * and near the screen are left alone: skipping clips what a block overflows.
 */

const FAR = "vt-far";
/** Below this a note is cheap, and watching it costs more than it saves. */
const MIN_BLOCKS = 100;

export type FarBlocks = {
  /** The blocks in the pane changed. */
  replaced(removed: readonly Element[], added: readonly Element[]): void;
  stop(): void;
};

export function skipFarBlocks(pane: HTMLElement): FarBlocks {
  let width = pane.clientWidth;
  let watching = false;
  let frame = 0;

  const seen = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting, boundingClientRect } of entries) {
        const block = target as HTMLElement;
        // Off screen as a whole, as when a phone shows only the editor.
        if (!isIntersecting && boundingClientRect.height === 0) continue;
        if (!isIntersecting) {
          block.style.setProperty("--vt-far-height", `${boundingClientRect.height}px`);
        }
        block.classList.toggle(FAR, !isIntersecting);
      }
    },
    { root: pane, rootMargin: "100% 0px" },
  );

  const watchAll = () => {
    watching = pane.children.length >= MIN_BLOCKS;
    if (watching) for (const block of pane.children) seen.observe(block);
  };

  /** The heights may be wrong now: draw everything once and measure again. */
  const measureAgain = () => {
    seen.disconnect();
    pane.querySelectorAll(`:scope > .${FAR}`).forEach((el) => el.classList.remove(FAR));
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(watchAll);
  };

  const resized = new ResizeObserver(() => {
    if (pane.clientWidth === width) return;
    width = pane.clientWidth;
    measureAgain();
  });
  resized.observe(pane);
  document.fonts.addEventListener("loadingdone", measureAgain);
  measureAgain();

  return {
    replaced(removed, added) {
      if (watching !== pane.children.length >= MIN_BLOCKS) return measureAgain();
      if (!watching) return;
      for (const block of removed) seen.unobserve(block);
      for (const block of added) seen.observe(block);
    },
    stop() {
      cancelAnimationFrame(frame);
      seen.disconnect();
      resized.disconnect();
      document.fonts.removeEventListener("loadingdone", measureAgain);
    },
  };
}
