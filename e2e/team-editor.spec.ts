import { expect, test, type Browser, type Page } from "@playwright/test";
import { editorDocText, prepareApp, replaceDocWithMarker, waitConnected } from "./helpers";

/** Team rooms in the editor: moving a room in, passes, taking access away. */

const HEADERS = { "x-vimtex-team": "1" };
type Team = { id: string; name: string };

async function api<T>(page: Page, method: string, url: string, data?: object): Promise<T> {
  const res = await page.request.fetch(`/api/teams${url}`, { method, headers: HEADERS, data });
  expect(res.ok(), `${method} ${url}: ${res.status()}`).toBeTruthy();
  return (await res.json()) as T;
}

async function person(
  browser: Browser,
  name: string,
  variant: "studio" | "forge" = "studio",
): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await prepareApp(page, { displayName: name, variant });
  return page;
}

async function newTeam(page: Page): Promise<Team> {
  const team = await api<Team>(page, "POST", "", { name: "Topology Lab", myName: "Ada Moss" });
  // What the /team page remembers after signing in. Runs after prepareApp's clearing.
  await page.addInitScript((t) => {
    if (!localStorage.getItem("vimtex:teams")) {
      localStorage.setItem("vimtex:teams", JSON.stringify([{ id: t.id, name: t.name }]));
    }
  }, team);
  return team;
}

async function join(owner: Page, team: Team, page: Page, name: string, role = "member") {
  const { token } = await api<{ token: string }>(owner, "POST", `/${team.id}/invites`, { role });
  const { member } = await api<{ member: { id: string } }>(page, "POST", `/${team.id}/join`, { token, name });
  return member.id;
}

let n = 0;
async function newRoom(page: Page): Promise<{ room: string; edit: string }> {
  const room = `teamroom${(n += 1)}${Date.now().toString(16)}`;
  const res = await page.request.post(`/api/rooms/${room}/capabilities`, { data: {} });
  return { room, edit: ((await res.json()) as { edit: string }).edit };
}

async function teamRoom(owner: Page, team: Team) {
  const made = await newRoom(owner);
  await api(owner, "POST", `/${team.id}/rooms`, { roomId: made.room, edit: made.edit, title: "Knots" });
  return made;
}

const open = (page: Page, room: string, team: Team) =>
  page.goto(`/?room=${room}&team=${team.id}`, { waitUntil: "domcontentloaded" });
const editable = (page: Page) => page.locator(".cm-content").getAttribute("contenteditable");
const banner = (page: Page) => page.locator(".vt-reconnect-banner");

test("moving a room says what changes, keeps the text, and leaves no pass behind", async ({ browser }) => {
  const ada = await person(browser, "Ada");
  const team = await newTeam(ada);
  const { room, edit } = await newRoom(ada);
  // A room password is for links; members are never asked.
  await ada.request.patch(`/api/rooms/${room}/meta`, {
    headers: { "x-vimtex-edit": edit },
    data: { password: "knots-1234" },
  });
  await ada.goto(`/?room=${room}#edit=${edit}`);
  await ada.getByRole("dialog").getByRole("textbox").fill("knots-1234");
  await ada.keyboard.press("Enter");
  await waitConnected(ada);
  await replaceDocWithMarker(ada, "Seifert surfaces");

  await ada.getByRole("button", { name: "Share room" }).click();
  await ada.getByRole("button", { name: /move to a team/i }).click();
  const dialog = ada.getByRole("dialog");
  await expect(dialog.getByLabel("Title in the team")).toHaveValue(/Seifert/);
  await expect(dialog).toContainText("Every edit link and view link stops working");
  await dialog.getByRole("radio", { name: /^Links can view Anyone/ }).check();
  await expect(dialog).toContainText("View-only links and embeds keep working");
  await dialog.getByRole("button", { name: "Move the room" }).click();

  await ada.waitForURL((url) => url.searchParams.get("team") === team.id);
  await waitConnected(ada);
  await expect.poll(() => editorDocText(ada)).toContain("Seifert surfaces");
  await expect(ada.getByRole("dialog")).toHaveCount(0);

  const { pass } = await api<{ pass: string }>(ada, "POST", `/${team.id}/rooms/${room}/pass`);
  const kept = await ada.evaluate(() =>
    [location.href, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })].join(" "),
  );
  // Every pass for this room starts with the same claims.
  expect(kept).not.toContain(pass.slice(0, 40));
  expect(new URL(ada.url()).hash).toBe("");

  await ada.goto("/rooms");
  await expect(ada.locator(`[data-room-id="${room}"] a`)).toHaveAttribute(
    "href",
    `/?room=${room}&team=${team.id}`,
  );
});

test("the share panel of a team room manages links, and versions carry the member's name", async ({ browser }) => {
  const ada = await person(browser, "a typed nickname");
  const team = await newTeam(ada);
  const { room, edit } = await teamRoom(ada, team);
  await open(ada, room, team);
  await waitConnected(ada);
  await replaceDocWithMarker(ada, "Jones polynomial");

  await ada.getByRole("button", { name: "Share room" }).click();
  const share = ada.getByRole("dialog", { name: "Share room" });
  await expect(share).toContainText("Every member of Topology Lab can edit this room");
  await expect(share.getByRole("button", { name: /copy edit link/i })).toHaveCount(0);
  await expect(share.getByRole("button", { name: /make new links/i })).toHaveCount(0);
  await share.getByRole("button", { name: "Copy team address" }).click();
  await share.getByRole("radio", { name: /^Links can view Anyone/ }).check();
  await share.getByRole("button", { name: "Make new links…" }).click();
  await share.getByRole("button", { name: "Make new links", exact: true }).click();
  await expect(share.getByRole("button", { name: "Copy edit link" })).toHaveCount(0);
  await ada.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await share.getByRole("button", { name: "Copy view-only link" }).click();
  const link = await ada.evaluate(() => navigator.clipboard.readText());
  await share.getByRole("button", { name: "Close" }).click();

  const reader = await person(browser, "Reader");
  await reader.goto(link);
  await expect.poll(() => editorDocText(reader).catch(() => "")).toContain("Jones polynomial");
  expect(await editable(reader)).toBe("false");
  // The edit link from before the move no longer opens the room, and says so.
  const old = await person(browser, "Old link");
  await old.goto(`/?room=${room}#edit=${edit}`);
  await expect(old.getByRole("heading", { name: "This room belongs to a team" })).toBeVisible();

  await ada.getByRole("button", { name: "History", exact: true }).click();
  await ada.getByLabel("Version name").fill("First draft");
  await ada.getByRole("button", { name: "Save", exact: true }).click();
  await expect(ada.locator(".vt-history-timeline__author")).toHaveText("Ada Moss");
});

test("a role change reaches an open room, and removal ends it", async ({ browser }) => {
  const ada = await person(browser, "Ada");
  const bo = await person(browser, "Bo");
  const team = await newTeam(ada);
  const member = await join(ada, team, bo, "Bo Lind");
  const { room } = await teamRoom(ada, team);
  await open(ada, room, team);
  await waitConnected(ada);
  await replaceDocWithMarker(ada, "shared line");
  await open(bo, room, team);
  await expect.poll(() => editorDocText(bo).catch(() => "")).toContain("shared line");
  expect(await editable(bo)).toBe("true");
  await bo.evaluate(() => Object.assign(window, { samePage: true }));

  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "view" });
  await expect.poll(() => editable(bo)).toBe("false");
  await expect.poll(() => editorDocText(bo).catch(() => "")).toContain("shared line");
  await expect(bo.getByText("View only", { exact: true })).toBeVisible();

  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "edit" });
  await expect.poll(() => editable(bo)).toBe("true");
  expect(await bo.evaluate(() => "samePage" in window)).toBe(true);

  // Out of reach of the team: edits wait in this tab and go out with a new pass.
  // (A browser set offline keeps its open socket, so the pass is cut off instead.)
  await waitConnected(bo);
  await bo.route("**/pass", (route) => route.abort());
  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "view" });
  await expect(banner(bo)).toBeVisible();
  await replaceDocWithMarker(bo, "written alone");
  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "edit" });
  await bo.unroute("**/pass");
  await expect(banner(bo)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => editorDocText(ada)).toContain("written alone");

  // The same, but edit access is gone: the text stays until Bo decides.
  await bo.route("**/pass", (route) => route.abort());
  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "view" });
  await expect(banner(bo)).toBeVisible();
  await replaceDocWithMarker(bo, "never sent");
  await bo.unroute("**/pass");
  await expect(banner(bo)).toContainText("your last changes were not saved", { timeout: 30_000 });
  expect(await editorDocText(bo)).toContain("never sent");
  await bo.getByRole("button", { name: "Reload to read" }).click();
  await expect.poll(() => editorDocText(bo).catch(() => "")).toContain("written alone");
  expect(await editable(bo)).toBe("false");
  expect(await editorDocText(ada)).not.toContain("never sent");

  let asked = 0;
  await api(ada, "DELETE", `/${team.id}/members/${member}`);
  await expect(banner(bo)).toContainText("no longer signed in to this team");
  bo.on("request", (req) => (asked += req.url().includes("/pass") ? 1 : 0));
  await bo.waitForTimeout(2500);
  expect(asked, "it stops asking").toBe(0);
  await bo.reload();
  await expect(bo.getByRole("heading", { name: "Sign in to your team" })).toBeVisible();
  await expect(bo.getByRole("link", { name: "Go to the team" })).toHaveAttribute("href", `/team/${team.id}`);
});

test("a member who loses one room is told, and other rooms still open", async ({ browser }) => {
  const ada = await person(browser, "Ada");
  const cy = await person(browser, "Cy", "forge");
  const team = await newTeam(ada);
  await join(ada, team, cy, "Cy Ward");
  const first = await teamRoom(ada, team);
  const second = await teamRoom(ada, team);
  await open(cy, first.room, team);
  await waitConnected(cy);
  await open(cy, second.room, team);
  await waitConnected(cy);

  // A slow answer must not leave the last room's "Connected" on screen.
  await cy.route("**/pass", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  // Back to the first tab in Forge: the team is remembered per room.
  await cy.getByRole("tab").first().click();
  await expect.poll(() => cy.url()).toContain(`room=${first.room}`);
  expect(cy.url()).toContain(`team=${team.id}`);
  await waitConnected(cy);
  await cy.unroute("**/pass");

  await api(ada, "PATCH", `/${team.id}/rooms/${first.room}`, { defaultAccess: "none" });
  await expect(banner(cy)).toContainText("Your access to this room was taken away");
  await cy.reload();
  await expect(cy.getByRole("heading", { name: "This room is not open to you" })).toBeVisible();
  await open(cy, second.room, team);
  await waitConnected(cy);
});

const kept = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("vimtex:unsent:")));

test("unsent text goes when access goes, and waits when only signed out", async ({ browser }) => {
  const ada = await person(browser, "Ada");
  const bo = await person(browser, "Bo");
  const team = await newTeam(ada);
  await join(ada, team, bo, "Bo Lind");
  const { room } = await teamRoom(ada, team);
  await open(ada, room, team);
  await waitConnected(ada);
  await replaceDocWithMarker(ada, "shared line");
  await open(bo, room, team);
  await expect.poll(() => editorDocText(bo).catch(() => "")).toContain("shared line");
  bo.on("dialog", (dialog) => void dialog.accept());

  // Signed out while the room is open: the text waits for the next sign-in.
  const cookies = await bo.context().cookies();
  await bo.context().clearCookies();
  // Not the mark that keeps prepareApp from clearing storage again.
  await bo.context().addCookies(cookies.filter((c) => c.name === "vimtex_test_cleared"));
  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "view" });
  await expect(banner(bo)).toContainText("no longer signed in to this team");
  await replaceDocWithMarker(bo, "waits for sign-in");
  await expect.poll(() => kept(bo)).toHaveLength(1);
  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "edit" });
  await bo.reload();
  await expect(bo.getByRole("heading", { name: "Sign in to your team" })).toBeVisible();
  expect(await kept(bo)).toHaveLength(1);
  expect(await editorDocText(ada)).not.toContain("waits for sign-in");
  await bo.context().addCookies(cookies);
  await bo.getByRole("button", { name: "Try again" }).click();
  await waitConnected(bo);
  await expect.poll(() => editorDocText(ada)).toContain("waits for sign-in");

  // Access taken away while cut off, and noticed only on the next visit.
  await bo.route("**/pass", (route) => route.abort());
  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "view" });
  await expect(banner(bo)).toContainText("kept in this browser");
  await replaceDocWithMarker(bo, "must not stay");
  await expect
    .poll(() => bo.evaluate((id) => (localStorage.getItem(`vimtex:unsent:${id}`) ?? '"sent":true').includes('"sent":true'), room))
    .toBe(false);
  await api(ada, "PATCH", `/${team.id}/rooms/${room}`, { defaultAccess: "none" });
  await bo.goto("/rooms");
  expect(await kept(bo)).toHaveLength(1);
  await bo.unroute("**/pass");
  await open(bo, room, team);
  await expect(bo.getByRole("heading", { name: "This room is not open to you" })).toBeVisible();
  expect(await kept(bo)).toHaveLength(0);
  await expect(bo.locator("body")).not.toContainText("must not stay");
  await expect(bo.getByRole("textbox")).toHaveCount(0);
  expect(await editorDocText(ada)).not.toContain("must not stay");
});

test("a link stopped between visits opens nothing and leaves no copy", async ({ browser }) => {
  const ada = await person(browser, "Ada");
  const guest = await person(browser, "Guest");
  const team = await newTeam(ada);
  const { room, edit } = await newRoom(ada);
  await guest.goto(`/?room=${room}#edit=${edit}`);
  await waitConnected(guest);
  await replaceDocWithMarker(guest, "guest text");
  // A copy left from a visit whose last edits did not arrive.
  await expect.poll(() => kept(guest)).toHaveLength(0);
  await guest.evaluate((id) => {
    localStorage.setItem(`vimtex:unsent:${id}`, JSON.stringify({ savedAt: Date.now(), sent: false, update: "AAA=" }));
  }, room);
  await api(ada, "POST", `/${team.id}/rooms`, { roomId: room, edit, title: "Knots" });
  await expect(banner(guest)).toContainText("The link you used no longer opens this room");
  expect(await kept(guest)).toHaveLength(0);
  await guest.evaluate((id) => {
    localStorage.setItem(`vimtex:unsent:${id}`, JSON.stringify({ savedAt: Date.now(), sent: false, update: "AAA=" }));
  }, room);
  await guest.goto(`/?room=${room}#edit=${edit}`);
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "This room belongs to a team" })).toBeVisible();
  expect(await kept(guest)).toHaveLength(0);
});

test("team room on a phone", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "phone layout only");
  const page = await (await browser.newContext(info.project.use)).newPage();
  await prepareApp(page, { displayName: "Ada" });
  const team = await newTeam(page);
  const { room } = await teamRoom(page, team);
  await open(page, room, team);
  await waitConnected(page);
  await page.getByRole("button", { name: "Share room" }).click();
  await expect(page.getByRole("dialog")).toContainText("Every member of Topology Lab");
});
