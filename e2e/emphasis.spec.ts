import { expect, test, type Page } from "@playwright/test";
import { buildEmbedUrl } from "../lib/embed-link";
import { prepareApp, waitConnected } from "./helpers";

const NOTE = String.raw`# On **finite** groups
**Group**: a *set* where 2 * 3 * 4 = 24
\textbf{Let \(x\) be} in a*b*c
**<img src=x onerror="window.hit=1">** end
- one
- two
last`;

type View = {
  state: {
    doc: { toString(): string };
    selection: { main: { head: number } };
  };
  coordsAtPos(at: number, side?: number): { left: number } | null;
};

/** Runs in the page: the note, the caret, and how far the caret is off. */
const readEditor = (page: Page) =>
  page.evaluate(() => {
    const content = document.querySelector(".cm-content") as unknown as {
      cmTile?: { root: { view: View } };
      cmView?: { rootView: { view: View } };
    };
    const view = (content.cmTile?.root.view ?? content.cmView?.rootView.view)!;
    const { head } = view.state.selection.main;
    const caret = document.querySelector(".cm-fat-cursor, .cm-cursor-primary");
    const drawn = caret?.getBoundingClientRect().left ?? NaN;
    return {
      text: view.state.doc.toString(),
      head,
      off: Math.abs(drawn - view.coordsAtPos(head, 1)!.left),
    };
  });

async function openNote(page: Page, url: string, view: "realtime" | "split", mode: "vim" | "standard" = "vim") {
  await prepareApp(page, { displayName: "Writer", editorMode: mode });
  await page.addInitScript((mode) => localStorage.setItem("vimtex:viewMode", mode), view);
  await page.goto(url);
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  await waitConnected(page);
}

async function write(page: Page, note: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("ggdGi");
  await page.keyboard.insertText(note);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await readEditor(page)).text).toBe(note);
}

const newRoom = () => `/?room=bold-${Date.now().toString(16)}`;

test("Live view hides the marks except on the caret's line", async ({ page }) => {
  await openNote(page, newRoom(), "realtime");
  await write(page, NOTE);
  const lines = page.locator(".cm-line");
  await expect(lines.nth(0)).toHaveText("# On finite groups");
  await expect(lines.nth(1)).toHaveText(/^Group: a set where/);
  await expect(lines.nth(1).locator(".cm-noteStrong")).toHaveCSS("font-weight", "700");
  await expect(lines.nth(1).locator(".cm-noteEm")).toHaveCSS("font-style", "italic");
  await expect(lines.nth(2)).toContainText(/^Let /);
  await expect(lines.nth(2)).toContainText("a*b*c");

  await page.keyboard.type("2G0");
  await expect(lines.nth(1)).toHaveText(/^\*\*Group\*\*: a \*set\*/);
  await expect(lines.nth(0)).toHaveText("# On finite groups");
  expect((await readEditor(page)).text).toBe(NOTE);
});

test("Vim motions step over every star, and the caret is where it says", async ({ page }) => {
  await openNote(page, newRoom(), "realtime");
  await write(page, "one\n**Group** is *a set*\nthree");
  await page.keyboard.type("gg0j");
  const seen: number[] = [];
  for (let i = 0; i < 12; i += 1) {
    // The caret is drawn a frame after the key.
    await expect.poll(async () => (await readEditor(page)).off).toBeLessThan(1.5);
    seen.push((await readEditor(page)).head - 4);
    await page.keyboard.press("l");
  }
  expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  // Down and up keep the column of the text, hidden stars counted.
  await page.keyboard.type("0lljk");
  expect((await readEditor(page)).head - 4).toBe(2);
  await page.keyboard.type("ciwRing");
  await page.keyboard.press("Escape");
  await page.keyboard.type("G");
  await expect(page.locator(".cm-line").nth(1)).toHaveText("Ring is a set");
  await page.keyboard.type("kdd");
  expect((await readEditor(page)).text).toBe("one\nthree");
});

test("stars typed one by one never change the text", async ({ page }) => {
  await openNote(page, newRoom(), "realtime", "standard");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.type("a **bold** and *it*\nnext **one", { delay: 15 });
  await expect(page.locator(".cm-line").first()).toHaveText("a bold and it");
  expect((await readEditor(page)).text).toBe("a **bold** and *it*\nnext **one");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("!");
  expect((await readEditor(page)).text).toBe("a **bold** and *it!*\nnext **one");
});

test("two people type beside each other's stars", async ({ page, browser }) => {
  await openNote(page, newRoom(), "realtime", "standard");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("**first** line\n**second** line");
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await openNote(other, page.url(), "realtime", "standard");
    await expect(other.locator(".cm-line").nth(1)).toContainText("second");
    await other.locator(".cm-line").nth(1).click();
    await other.keyboard.press("End");
    await page.locator(".cm-line").first().click();
    await page.keyboard.press("End");
    await Promise.all([
      page.keyboard.type(" and **mine** *too*", { delay: 25 }),
      other.keyboard.type(" and **theirs** *too*", { delay: 25 }),
    ]);
    const both = "**first** line and **mine** *too*\n**second** line and **theirs** *too*";
    await expect.poll(async () => (await readEditor(page)).text).toBe(both);
    await expect.poll(async () => (await readEditor(other)).text).toBe(both);
    // Each sees the marks on their own line only.
    await expect(page.locator(".cm-line").nth(1)).toContainText("second line and theirs too");
    await expect(other.locator(".cm-line").nth(0)).toContainText("first line and mine too");
  } finally {
    await context.close();
  }
});

test("the preview, print and embed pages draw it and run nothing", async ({ page, request, baseURL }) => {
  const room = `bold${Date.now().toString(16)}`;
  const res = await request.post(`/api/rooms/${room}/capabilities`, {
    data: { includeViewToken: true },
  });
  const { edit, viewToken } = (await res.json()) as { edit: string; viewToken: string };
  await openNote(page, `/?room=${room}#edit=${edit}`, "split");
  await write(page, NOTE);
  const check = async (root: string) => {
    const at = page.locator(root);
    await expect(at.locator("h1 strong")).toHaveText("finite");
    await expect(at.locator("p strong").first()).toHaveText("Group");
    await expect(at.locator("p strong").first()).toHaveCSS("font-weight", "700");
    await expect(at.locator("p em").first()).toHaveCSS("font-style", "italic");
    await expect(at.locator("p strong .katex")).not.toHaveCount(0);
    await expect(at.locator("ul > li")).toHaveText(["one", "two"]);
    await expect(at.locator("ul")).toHaveCSS("list-style-type", "disc");
    await expect(at.locator("img")).toHaveCount(0);
    await expect(at).toContainText("a*b*c");
    expect(await page.evaluate(() => (window as never as { hit?: number }).hit)).toBeUndefined();
  };
  if (page.viewportSize()!.width > 700) await check(".latex-preview:not(.vt-print-root)");
  await page.evaluate(() => (window.print = () => {}));
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/search|command/i).fill("pdf");
  await page.getByRole("option", { name: /pdf/i }).first().click();
  await check(".vt-print-root");
  await page.goto(buildEmbedUrl(new URL(baseURL!).origin, room, viewToken, "light"));
  await check(".vt-embed .latex-preview");
});
