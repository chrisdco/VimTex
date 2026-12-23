import { expect, test, type Page } from "@playwright/test";
import { joinStudioRoom } from "./helpers";

/** Note text per line, without the other person's caret label. */
const lines = (page: Page) =>
  page.locator(".cm-content .cm-line").evaluateAll((els) =>
    els.map((el) => {
      const line = el.cloneNode(true) as HTMLElement;
      line.querySelectorAll(".cm-ySelectionCaret").forEach((c) => c.remove());
      return (line.textContent ?? "").replace(/\u2060/g, "");
    }),
  );

/** Replace the note with two short lines, caret on the first character. */
async function twoLines(page: Page) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("ggdGiab");
  await page.keyboard.press("Enter");
  await page.keyboard.type("cd");
  await page.keyboard.press("Escape");
  await page.keyboard.type("gg0");
  await expect.poll(() => lines(page)).toEqual(["ab", "cd"]);
}

test("Vim block mode edits every line, syncs, and undoes in one step", async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name === "mobile", "Needs a hardware keyboard");
  const room = await joinStudioRoom(page);
  const context = await browser.newContext();
  const peer = await context.newPage();
  await joinStudioRoom(peer, { room, name: "Peer" });

  await twoLines(page);
  await expect.poll(() => lines(peer)).toEqual(["ab", "cd"]);

  // Delete a column.
  await page.keyboard.press("Control+v");
  await page.keyboard.type("jd");
  await expect.poll(() => lines(page)).toEqual(["b", "d"]);
  await expect.poll(() => lines(peer)).toEqual(["b", "d"]);
  await page.keyboard.type("u");
  await expect.poll(() => lines(page)).toEqual(["ab", "cd"]);

  // Insert before a column.
  await page.keyboard.type("gg0");
  await page.keyboard.press("Control+v");
  await page.keyboard.type("jIxy");
  await page.keyboard.press("Escape");
  await expect.poll(() => lines(page)).toEqual(["xyab", "xycd"]);
  await expect.poll(() => lines(peer)).toEqual(["xyab", "xycd"]);
  await page.keyboard.type("u");
  await expect.poll(() => lines(page)).toEqual(["ab", "cd"]);

  // Back to one caret: typing changes one line only.
  await page.keyboard.type("gg0iz");
  await page.keyboard.press("Escape");
  await expect.poll(() => lines(page)).toEqual(["zab", "cd"]);
  await expect.poll(() => lines(peer)).toEqual(["zab", "cd"]);

  // A click with Ctrl moves the caret; it does not add a second one.
  await page.locator(".cm-line").nth(1).click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.type("iq");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await lines(page))[0]).toBe("zab");
  await context.close();
});
