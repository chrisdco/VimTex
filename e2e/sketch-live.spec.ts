import { expect, test, type Page } from "@playwright/test";
import { openImportExportMenu, prepareApp, waitConnected } from "./helpers";


const inEditor = <T>(page: Page, read: string) =>
  page.evaluate((body) => {
    const content = document.querySelector(".cm-content") as unknown as {
      cmTile: { root: { view: unknown } };
    };
    return new Function("view", `return ${body}`)(content.cmTile.root.view);
  }, read) as Promise<T>;
const source = (page: Page) => inEditor<string>(page, "view.state.doc.toString()");
const caretLine = (page: Page) =>
  inEditor<number>(page, "view.state.doc.lineAt(view.state.selection.main.head).number");

async function openLive(page: Page, url: string, opts: { name?: string; vim?: boolean } = {}) {
  await prepareApp(page, {
    displayName: opts.name ?? "Ada",
    editorMode: opts.vim ? "vim" : "standard",
  });
  await page.addInitScript(() => localStorage.setItem("vimtex:viewMode", "realtime"));
  await page.goto(url);
  await expect(page.locator(".cm-content")).toBeAttached({ timeout: 30_000 });
  await waitConnected(page);
}

async function command(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/search|command/i).fill(text);
  await page.keyboard.press("Enter");
}

async function draw(page: Page, points: Array<[number, number]>) {
  const box = (await page.locator(".vt-sketch-canvas").boundingBox())!;
  const at = ([x, y]: [number, number]) =>
    [box.x + x * box.width, box.y + y * box.height] as const;
  await page.mouse.move(...at(points[0]!));
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps: 6 });
  await page.mouse.up();
}

/** Adds a sketch after the caret's line, with one line per given height. */
async function addSketch(page: Page, heights: number[]) {
  await command(page, "Add a sketch");
  await expect(page.getByRole("dialog", { name: "Sketch" })).toBeVisible();
  for (const y of heights) await draw(page, [[0.1, y], [0.9, y]]);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog", { name: "Sketch" })).toHaveCount(0);
}

const live = (page: Page) => page.locator(".cm-content .vt-sketch");
const paths = (page: Page) => page.locator(".cm-content .vt-sketch path");
const shot = (page: Page, name: string) =>
  process.env.SKETCH_SHOTS
    ? page.screenshot({ path: `${process.env.SKETCH_SHOTS}/${name}.png` })
    : null;

async function secret(page: Page, room: string) {
  const caps = await page.request.post(`/api/rooms/${room}/capabilities`, {
    data: { includeViewToken: true },
  });
  return (await caps.json()) as { edit: string; viewToken: string };
}

test("Live view draws a sketch in place and follows other people's strokes", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  const room = `sketchlive-${Date.now().toString(16)}`;
  const { edit, viewToken } = await secret(page, room);
  await openLive(page, `/?room=${room}#edit=${edit}`);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Above \\( x^2 \\)\nBelow\nEnd");
  await page.keyboard.press("ControlOrMeta+Home");
  await addSketch(page, [0.3]);
  await expect(paths(page)).toHaveCount(1);
  await expect(page.locator(".cm-content")).not.toContainText("[sketch:");
  await shot(page, `live-${info.project.name}`);

  const other = await browser.newContext({ viewport: info.project.use.viewport });
  const viewer = await other.newPage();
  await openLive(viewer, `/?room=${room}#view=${viewToken}`, { name: "Viewer" });
  await expect(paths(viewer)).toHaveCount(1);
  await expect(viewer.locator(".vt-sketch-edit")).toHaveCount(0);

  // The button keeps the focus while the drawing under it changes.
  const button = page.locator(".cm-content .vt-sketch-edit");
  await button.focus();
  await page.keyboard.press("Enter");
  await draw(page, [[0.2, 0.7], [0.8, 0.7]]);
  await expect(paths(viewer)).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(paths(page)).toHaveCount(2);
  await expect(button).toBeFocused();

  // Typing elsewhere leaves the drawing's element alone.
  await live(page).evaluate((el) => el.setAttribute("data-same", "1"));
  await page.locator(".cm-line", { hasText: "Below" }).click();
  await page.keyboard.type(" typed here");
  await expect(live(page)).toHaveAttribute("data-same", "1");

  // The caret on its line shows the source; leaving draws it again.
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".cm-content")).toContainText("[sketch:");
  await expect(live(page)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(paths(page)).toHaveCount(2);
  await other.close();
});

test("Vim moves over a drawn sketch one line at a time, with its number", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keys");
  await openLive(page, `/?room=sketchvim-${Date.now().toString(16)}`, { vim: true });
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("ggdGi");
  await page.keyboard.insertText("one\ntwo");
  await page.keyboard.press("Escape");
  await addSketch(page, [0.5]);
  await page.locator(".cm-line", { hasText: "two" }).click();
  await page.keyboard.type("Go");
  await page.keyboard.insertText(Array.from({ length: 60 }, (_, i) => `row ${i}`).join("\n"));
  await page.keyboard.press("Escape");
  await page.keyboard.type("gg");
  await expect.poll(() => caretLine(page)).toBe(1);
  for (const [key, line] of [["j", 2], ["j", 3], ["j", 4], ["j", 5], ["k", 4], ["k", 3], ["k", 2], ["k", 1], ["2j", 3], ["j", 4], ["3k", 1]] as const) {
    await page.keyboard.type(key);
    await expect.poll(() => caretLine(page), { message: `${key} to ${line}` }).toBe(line);
  }
  // Numbers sit at the top of their own line.
  const gap = await page.evaluate(() => {
    const numbers = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")]
      .filter((el) => el.getBoundingClientRect().height > 100);
    const sketch = document.querySelector(".cm-sketch-widget")!.getBoundingClientRect();
    return numbers.map((el) => Math.abs(el.getBoundingClientRect().top - sketch.top));
  });
  expect(gap.length).toBeGreaterThan(0);
  expect(Math.min(...gap)).toBeLessThan(30);
  // To the end and back leaves the pane where it was.
  await page.keyboard.type("G");
  await expect.poll(() => caretLine(page)).toBeGreaterThan(60);
  await expect(page.locator(".cm-fat-cursor").first()).toBeInViewport();
  await page.keyboard.type("gg");
  await expect.poll(() => page.locator(".cm-scroller").evaluate((el) => el.scrollTop)).toBeLessThan(12);
  await page.keyboard.type("jjdd");
  await expect(live(page)).toHaveCount(0);
  await page.keyboard.type("p");
  await page.keyboard.type("gg");
  await expect(paths(page)).toHaveCount(1);
});

const ids = async (page: Page) =>
  [...(await source(page)).matchAll(/^\[sketch:([a-z0-9]+)\]$/gm)].map((match) => match[1]!);
const plain = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test("a sketch pasted into another room, or the same note, brings its strokes", async ({
  page,
  isMobile,
}, info) => {
  test.skip(isMobile, "keys");
  test.setTimeout(90_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const stamp = Date.now().toString(16);
  await openLive(page, `/?room=copya-${stamp}`);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Top");
  await addSketch(page, [0.3, 0.6]);
  const [first] = await ids(page);

  // Same note: a copy of its own.
  await page.locator(".cm-line", { hasText: "Top" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  expect(await plain(page)).toBe(await source(page));
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await ids(page)).length).toBe(2);
  const [kept, copy] = await ids(page);
  expect(kept).toBe(first);
  expect(copy).not.toBe(first);
  await expect(paths(page)).toHaveCount(4);
  await live(page).nth(1).getByRole("button", { name: "Edit" }).focus();
  await page.keyboard.press("Enter");
  await draw(page, [[0.2, 0.8], [0.8, 0.8]]);
  await page.keyboard.press("Escape");
  await expect(live(page).nth(0).locator("path")).toHaveCount(2);
  await expect(live(page).nth(1).locator("path")).toHaveCount(3);

  // With nothing selected, copy takes the caret's whole line.
  await page.locator(".cm-line", { hasText: "Top" }).first().click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await ids(page)).length).toBe(3);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => ids(page)).toEqual([kept, copy]);

  // Cut and put back: the same sketch.
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+x");
  await expect.poll(() => source(page)).toBe("");
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(() => ids(page)).toEqual([kept, copy]);

  const other = await page.context().newPage();
  await openLive(other, `/?room=copyb-${stamp}`);
  await other.locator(".cm-content").click();
  await other.keyboard.press("ControlOrMeta+a");
  await other.keyboard.press("ControlOrMeta+v");
  await other.keyboard.press("ControlOrMeta+Home");
  await expect(paths(other)).toHaveCount(5);
  await shot(other, `pasted-${info.project.name}`);

  // The menu's copy of the whole note carries them too.
  await page.bringToFront();
  await page.evaluate(() => navigator.clipboard.writeText("old"));
  await command(page, "Copy VimTex source");
  await expect.poll(() => plain(page)).toBe(await source(page));
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("Escape");
  const third = await page.context().newPage();
  await openLive(third, `/?room=copyc-${stamp}`);
  await third.locator(".cm-content").click();
  await third.keyboard.press("ControlOrMeta+a");
  await third.keyboard.press("ControlOrMeta+v");
  await third.keyboard.press("ControlOrMeta+Home");
  await expect(paths(third)).toHaveCount(5);
  // Saved in that room, not only shown.
  await third.reload();
  await expect(paths(third)).toHaveCount(5, { timeout: 30_000 });
});

test("the menu copies strokes; hostile strokes are refused", async ({ page, isMobile }) => {
  test.skip(isMobile, "keys");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openLive(page, `/?room=copyd-${Date.now().toString(16)}`);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Top");
  await addSketch(page, [0.4]);
  const menu = await openImportExportMenu(page);
  await menu.getByRole("menuitem", { name: /copy/i }).click();
  await expect.poll(() => plain(page)).toBe(await source(page));
  await expect(menu).toHaveCount(0);
  await page.locator(".cm-line", { hasText: "Top" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(paths(page)).toHaveCount(1);

  await page.locator(".cm-content").evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "\n[sketch:evil1]\n[sketch:good1]\nlast");
    data.setData(
      "application/x-vimtex-sketches+json",
      JSON.stringify({
        sketches: {
          evil1: [{ c: 0, p: ["1\"/><img src=x onerror=alert(1)>", 2] }],
          good1: [{ c: 1, p: [10, 10, 90, 90] }, { c: 1, p: [1e9, 0] }],
        },
      }),
    );
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(live(page)).toHaveCount(3);
  await expect(paths(page)).toHaveCount(2);
  await expect(page.locator(".cm-content .vt-sketch-empty")).toHaveCount(1);
  await expect(page.locator(".cm-content img[src=x]")).toHaveCount(0);
});
