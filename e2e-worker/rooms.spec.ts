import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { editorDocText, prepareApp, replaceDocWithMarker, waitConnected } from "../e2e/helpers";

/**
 * The browser against the room server that production uses. The other browser
 * tests run on the Node server, which opens rooms that nobody made; this one
 * refuses them.
 */

type Room = { id: string; edit: string; owner: string; viewToken: string };

async function makeRoom(request: APIRequestContext): Promise<Room> {
  const id = `cf-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 8)}`;
  const res = await request.post(`/api/rooms/${id}/capabilities`, { data: { includeViewToken: true } });
  expect(res.ok(), `making a room: ${res.status()}`).toBe(true);
  return { id, ...((await res.json()) as Omit<Room, "id">) };
}

async function visit(browser: Browser, name: string, room: Room, link: "edit" | "view" = "edit"): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await prepareApp(page, { displayName: name });
  await page.goto(`/?room=${room.id}#${link}=${link === "edit" ? room.edit : room.viewToken}`);
  return page;
}

async function change(request: APIRequestContext, room: Room, data: object, auth?: string): Promise<{ authToken?: string }> {
  const res = await request.patch(`/api/rooms/${room.id}/meta`, {
    headers: { "x-vimtex-edit": room.edit, "x-vimtex-owner": room.owner, ...(auth ? { "x-vimtex-auth": auth } : {}) },
    data,
  });
  expect(res.ok(), `changing a room: ${res.status()}`).toBe(true);
  return (await res.json()) as { authToken?: string };
}

const text = (page: Page) => editorDocText(page).catch(() => "");

test("the front door makes a room that connects", async ({ page }) => {
  await prepareApp(page, { displayName: "Ada" });
  await page.goto("/");
  await waitConnected(page);
  await expect(page).toHaveURL(/[?&]room=/);
});

test("two people write, a reader only reads, and the text is kept", async ({ browser, request }) => {
  const room = await makeRoom(request);
  const ada = await visit(browser, "Ada", room);
  const bo = await visit(browser, "Bo", room);
  await waitConnected(ada);
  await waitConnected(bo);
  await replaceDocWithMarker(ada, "from ada");
  await expect.poll(() => text(bo)).toContain("from ada");
  await replaceDocWithMarker(bo, "from bo");
  await expect.poll(() => text(ada)).toContain("from bo");

  const reader = await visit(browser, "Cy", room, "view");
  await expect.poll(() => text(reader), { timeout: 20_000 }).toContain("from bo");
  await expect(reader.locator(".cm-content")).toHaveAttribute("contenteditable", "false");

  for (const page of [ada, bo, reader]) await page.context().close();
  const later = await visit(browser, "Ada", room);
  await expect.poll(() => text(later), { timeout: 20_000 }).toContain("from bo");
});

test("a room nobody made does not open an editor", async ({ page }) => {
  await prepareApp(page, { displayName: "Ada" });
  await page.goto(`/?room=never-made-${Date.now().toString(16)}`);
  await expect(page.getByText("There is no room at this address")).toBeVisible();
  await expect(page.locator(".cm-editor")).toHaveCount(0);
});

test("a new password asks everyone again, and the old unlock stops", async ({ browser, request }) => {
  const room = await makeRoom(request);
  const first = await change(request, room, { password: "first-password" });
  const bo = await visit(browser, "Bo", room);
  const ask = bo.getByRole("dialog");
  await ask.locator("input").fill("first-password");
  await bo.keyboard.press("Enter");
  await waitConnected(bo);
  await replaceDocWithMarker(bo, "behind a password");

  await change(request, room, { password: "second-password" }, first.authToken);
  await expect(ask.locator("input")).toBeVisible({ timeout: 20_000 });
  await ask.locator("input").fill("second-password");
  await bo.keyboard.press("Enter");
  await waitConnected(bo);
  await expect.poll(() => text(bo)).toContain("behind a password");
});

test("when a room expires, the whole note stays in the browser", async ({ browser, request }) => {
  const room = await makeRoom(request);
  const ada = await visit(browser, "Ada", room);
  await waitConnected(ada);
  await replaceDocWithMarker(ada, "keep all of this");
  await change(request, room, { expiresAt: Date.now() + 3_000 });
  await expect(ada.locator(".vt-reconnect-banner")).toContainText("This room has expired", { timeout: 30_000 });
  await ada.reload();
  await expect(ada.locator("textarea")).toHaveValue(/keep all of this/, { timeout: 20_000 });
});

test("the pages load and rooms work under the script policy", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) blocked.push(message.text());
  });
  for (const path of ["/welcome", "/rooms", "/manual", "/sign-in"]) await page.goto(path);
  await prepareApp(page, { displayName: "Ada" });
  await page.goto("/");
  await waitConnected(page);
  await replaceDocWithMarker(page, "$x^2$ under the policy");
  expect(blocked).toEqual([]);
});

test("only the browser that made a room can change its settings", async ({ browser, page }) => {
  await prepareApp(page, { displayName: "Ada" });
  await page.goto("/");
  await waitConnected(page);
  const kept = await page.evaluate(() => localStorage.getItem("vimtex:roomAccess") ?? "");
  expect(kept).toContain('"owner"');
  expect(page.url()).not.toContain("owner");
  const guest = await (await browser.newContext()).newPage();
  await prepareApp(guest, { displayName: "Bo" });
  await guest.goto(page.url());
  await waitConnected(guest);
  expect(await guest.evaluate(() => localStorage.getItem("vimtex:roomAccess") ?? "")).not.toContain('"owner"');
});
