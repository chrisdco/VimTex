import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { buildEmbedCode, buildEmbedUrl } from "../lib/embed-link";
import { buildNewNoteUrl } from "../lib/new-note-link";
import { editorDocText, insertMode, prepareApp, waitConnected } from "./helpers";

type Caps = { edit: string; viewToken: string };

async function makeRoom(request: APIRequestContext) {
  const room = `embed${Date.now().toString(16)}${Math.floor(Math.random() * 1e4)}`;
  const res = await request.post(`/api/rooms/${room}/capabilities`, {
    data: { includeViewToken: true },
  });
  expect(res.ok()).toBeTruthy();
  return { room, ...((await res.json()) as Caps) };
}

/** A different site: another port is another origin. */
async function hostPage(html: string): Promise<{ url: string; server: Server }> {
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><title>Course page</title><h1>Course page</h1>${html}`);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, server };
}

const origin = (baseURL: string | undefined) => new URL(baseURL!).origin;

async function openEditor(page: Page, room: string, edit: string) {
  await prepareApp(page, { displayName: "Writer" });
  await page.goto(`/?room=${room}#edit=${edit}`);
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  await waitConnected(page);
}

test.describe("embed", () => {
  test("shows a live edit made in another page, inside a real iframe", async ({
    page,
    browser,
    request,
    baseURL,
  }) => {
    const { room, edit, viewToken } = await makeRoom(request);
    const site = await hostPage(
      buildEmbedCode(buildEmbedUrl(origin(baseURL), room, viewToken, "light"), 400),
    );
    const readerContext = await browser.newContext();
    try {
      await openEditor(page, room, edit);
      const reader = await readerContext.newPage();
      const sockets: string[] = [];
      const requests: string[] = [];
      reader.on("websocket", (ws) => sockets.push(ws.url()));
      reader.on("request", (req) => requests.push(req.url()));
      await reader.goto(site.url);
      const frame = reader.frameLocator("iframe");
      await expect(frame.getByText("Live", { exact: true })).toBeVisible();

      await insertMode(page);
      const marker = `seen-live-${Date.now()}`;
      await page.keyboard.type(marker);
      await expect(frame.getByText(marker)).toBeVisible();

      // Read-only, and not listed as a person in the room.
      await expect(frame.locator(".cm-editor, input, textarea")).toHaveCount(0);
      await expect(frame.getByRole("link", { name: "Open in VimTex" })).toHaveAttribute(
        "href",
        new RegExp(`/\\?room=${room}#view=`),
      );
      const roomSockets = sockets.filter((url) => url.includes(`/${room}`));
      expect(roomSockets.length).toBeGreaterThan(0);
      for (const url of roomSockets) expect(url).not.toContain("edit=");
      for (const url of requests.filter((u) => u.startsWith("http"))) {
        expect(new URL(url).search).not.toContain(viewToken);
      }
    } finally {
      await readerContext.close();
      site.server.close();
    }
  });

  test("never uses an edit key, and removes it from the address", async ({
    page,
    request,
  }) => {
    const { room, edit } = await makeRoom(request);
    const sockets: string[] = [];
    page.on("websocket", (ws) => sockets.push(ws.url()));
    await page.goto(`/embed?room=${room}#edit=${edit}`);
    await expect(page.getByText("This embed link is incomplete")).toBeVisible();
    expect(page.url()).not.toContain(edit);
    expect(sockets.filter((url) => url.includes(room))).toEqual([]);
  });

  test("says so when the link is wrong, the room is locked or it expired", async ({
    page,
    request,
    baseURL,
  }) => {
    const { room, edit, viewToken } = await makeRoom(request);
    const url = buildEmbedUrl(origin(baseURL), room, viewToken);
    const patch = (data: object) =>
      request.patch(`/api/rooms/${room}/meta`, {
        headers: { "x-vimtex-edit": edit },
        data,
      });

    await page.goto(buildEmbedUrl(origin(baseURL), room, "wrongtoken1234567890ab"));
    await expect(page.getByText("This embed link does not open the note")).toBeVisible();

    await page.goto("about:blank");
    await page.goto(url);
    await expect(page.getByText(/Nothing written yet/)).toBeVisible();

    // Expires while someone is reading.
    expect((await patch({ expiresAt: Date.now() + 3_000 })).ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByText("This note has expired")).toBeVisible();

    const locked = await makeRoom(request);
    await request.patch(`/api/rooms/${locked.room}/meta`, {
      headers: { "x-vimtex-edit": locked.edit },
      data: { password: "open sesame" },
    });
    await page.goto(buildEmbedUrl(origin(baseURL), locked.room, locked.viewToken));
    await expect(page.getByText("This note has a password")).toBeVisible();
    await expect(page.getByRole("link", { name: "Open in VimTex" })).toBeVisible();
  });

  test("keeps the last text when the connection drops, then catches up", async ({
    page,
    browser,
    request,
    baseURL,
  }) => {
    const { room, edit, viewToken } = await makeRoom(request);
    await openEditor(page, room, edit);
    await insertMode(page);
    await page.keyboard.type("before the drop");

    const context = await browser.newContext();
    try {
      const reader = await context.newPage();
      let down = false;
      const open: Array<{ close: () => Promise<void> }> = [];
      await reader.routeWebSocket(new RegExp(`/${room}\\?`), (ws) => {
        if (down) {
          void ws.close();
          return;
        }
        ws.connectToServer();
        open.push(ws);
      });
      await reader.goto(buildEmbedUrl(origin(baseURL), room, viewToken));
      await expect(reader.getByText("before the drop")).toBeVisible();

      down = true;
      for (const ws of open) await ws.close();
      await expect(reader.getByText(/Offline\. Showing the last text/)).toBeVisible();
      await expect(reader.getByText("before the drop")).toBeVisible();

      await page.keyboard.type(" and after");
      down = false;
      await expect(reader.getByText("before the drop and after")).toBeVisible({
        timeout: 20_000,
      });
      await expect(reader.getByText("Live", { exact: true })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("says when every reader place is taken, and keeps trying", async ({
    page,
    request,
    baseURL,
  }) => {
    // Only the Worker limits readers, so its answers are stood in for here;
    // scripts/smoke-cf.mjs fills a real room.
    const { room, viewToken } = await makeRoom(request);
    await page.clock.install();
    let full = true;
    await page.routeWebSocket(new RegExp(`/${room}\\?`), (ws) => {
      if (full) void ws.close();
      else ws.connectToServer();
    });
    await page.route(`**/api/rooms/${room}/snapshots`, (route) =>
      route.fulfill({ json: { snapshots: [], readersFull: full } }),
    );
    await page.goto(buildEmbedUrl(origin(baseURL), room, viewToken));
    await expect(page.getByText("This room is full of readers")).toBeVisible();
    await expect(page.getByText("Waiting for a free place")).toBeVisible();

    full = false;
    await page.clock.runFor(60_000);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
  });

  test("a view-only visitor to a full room is told, and gets in later", async ({
    page,
    request,
  }) => {
    const { room, viewToken } = await makeRoom(request);
    await prepareApp(page, { displayName: "Reader" });
    await page.clock.install();
    let full = true;
    let joins = 0;
    await page.routeWebSocket(new RegExp(`/${room}\\?`), (ws) => {
      joins += 1;
      if (full) void ws.close();
      else ws.connectToServer();
    });
    await page.route(`**/api/rooms/${room}/snapshots`, (route) =>
      route.fulfill({ json: { snapshots: [], readersFull: full } }),
    );
    await page.goto(`/?room=${room}#view=${viewToken}`);
    const banner = page.getByText("This room is full of readers.");
    await expect(async () => {
      await page.clock.runFor(500);
      await expect(banner).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await page.clock.runFor(2_000);
    const before = joins;
    await page.clock.runFor(8_000);
    expect(joins, "no retries every few seconds").toBe(before);

    full = false;
    await page.clock.runFor(60_000);
    await expect(banner).toBeHidden();
  });

  test("only /embed may be framed", async ({ request }) => {
    const framing = async (path: string) => {
      const headers = (await request.get(path)).headers();
      return [
        headers["x-frame-options"],
        headers["content-security-policy"]?.includes("frame-ancestors 'none'"),
      ];
    };
    expect(await framing("/embed?room=abcd1234")).toEqual([undefined, false]);
    for (const path of [
      "/",
      "/?room=abcd1234",
      "/shared",
      "/new",
      "/embedx",
      "/embed/x",
    ]) {
      expect(await framing(path), path).toEqual(["DENY", true]);
    }
  });

  test("share offers embed code that holds the view link only", async ({
    page,
    request,
    isMobile,
  }) => {
    test.skip(isMobile, "same sheet; checked once");
    const { room, edit, viewToken } = await makeRoom(request);
    await openEditor(page, room, edit);
    await page.getByRole("button", { name: "Share room" }).click();
    await page.getByRole("button", { name: "Embed on a page…" }).click();
    const code = page.getByRole("textbox", { name: "Embed code" });
    await expect(code).toHaveValue(new RegExp(`#view=${viewToken}"`));
    await page.getByText("Dark", { exact: true }).click();
    await expect(code).toHaveValue(/theme=dark/);
    await page.getByRole("button", { name: "Copy embed code" }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(await code.inputValue());
    expect(copied).not.toContain(edit);
  });
});

test.describe("open with content", () => {
  test("makes a room only after the person confirms", async ({ page, baseURL }) => {
    await prepareApp(page, { displayName: "Opener" });
    const created: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/rooms/")) created.push(req.url());
    });
    await page.goto(
      buildNewNoteUrl(origin(baseURL), {
        title: "Gauss",
        tex: "Area + sign: \\(\\sqrt{\\pi}\\)\n<img src=x onerror=\"window.hacked=1\">",
      }),
    );
    await expect(page.getByRole("heading", { name: "Gauss" })).toBeVisible();
    await expect(page.locator(".vt-new__text .katex").first()).toBeVisible();
    await expect(page.locator(".vt-new__text img")).toHaveCount(0);
    expect(created).toEqual([]);

    await page.getByRole("button", { name: "Create note" }).click();
    await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => editorDocText(page)).toContain("Gauss");
    await expect.poll(() => editorDocText(page)).toContain("onerror");
    expect(new URL(page.url()).search).toMatch(/^\?room=[0-9a-f]{16}$/);
    expect(page.url()).not.toContain("tex=");
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
  });

  test("refuses empty and damaged links", async ({ page }) => {
    await page.goto("/new");
    await expect(page.getByText("This link has no text in it")).toBeVisible();
    await page.goto("/new#tex=100%");
    await expect(page.getByText("This link is damaged")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create note" })).toHaveCount(0);
  });

  test("shows the source first when the text defines macros", async ({
    page,
    baseURL,
  }) => {
    await page.goto(
      buildNewNoteUrl(origin(baseURL), {
        tex: "\\(\\def\\a#1{\\a{#1#1}}\\a{x}\\) and \\(y^2\\)",
      }),
    );
    const source = page.getByRole("button", { name: "Source" });
    await expect(source).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(page.locator(".vt-new__text .math-error")).toBeVisible();
    await expect(page.locator(".vt-new__text .katex").first()).toBeVisible();
  });
});
