import { expect, test, type Page } from "@playwright/test";
import { prepareApp, waitConnected } from "./helpers";

const source = (page: Page) =>
  page.evaluate(() => {
    const content = document.querySelector(".cm-content") as unknown as {
      cmTile: { root: { view: { state: { doc: { toString(): string } } } } };
    };
    return content.cmTile.root.view.state.doc.toString();
  });

test("typing over everything does not type the other person's name", async ({
  page,
  browser,
}) => {
  const room = `caret-${Date.now().toString(16)}`;
  const other = await browser.newContext();
  const peer = await other.newPage();
  for (const [who, name] of [[page, "Bob"], [peer, "Ada"]] as const) {
    await prepareApp(who, { displayName: name, editorMode: "standard" });
    await who.goto(`/?room=${room}`);
    await expect(who.locator(".cm-content")).toBeAttached({ timeout: 30_000 });
    await waitConnected(who);
  }
  const label = page.locator(".cm-ySelectionInfo");
  // The other person's caret waits on the empty last line.
  // Whether Chrome moves the label's text differs from run to run, so the
  // label must have none.
  for (let i = 0; i < 3; i += 1) {
    await peer.locator(".cm-content").click();
    await peer.keyboard.press("ControlOrMeta+a");
    await peer.keyboard.insertText("Hello\n[sketch:abcd]\n");
    await peer.keyboard.press("ControlOrMeta+End");
    await expect.poll(() => source(page)).toBe("Hello\n[sketch:abcd]\n");
    await expect(label).toHaveAttribute("data-name", "Ada");
    expect(await page.locator(".cm-ySelectionCaret").evaluate((el) => el.textContent)).toBe("");
    await page.locator(".cm-content").focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Gone");
    await expect.poll(() => source(page)).toBe("Gone");
  }
  await other.close();
});
