import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

async function startTeam(page: Page, name: string) {
  await prepareApp(page, { displayName: "Ana Ruiz" });
  await page.goto("/team");
  await page.getByLabel("Team name").fill(name);
  await page.getByLabel("Your name").fill("Ana Ruiz");
  await page.getByRole("button", { name: "Make the team" }).click();
  await expect(page.getByRole("heading", { name: "No rooms yet" })).toBeVisible({ timeout: 30_000 });
}

const goTo = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Team" }).getByRole("link", { name, exact: true }).click();

async function invite(page: Page, role: string) {
  await goTo(page, "People");
  await page.getByRole("button", { name: "Invite people" }).click();
  // Nobody here saved a passkey or codes yet.
  await expect(page.getByRole("link", { name: "Add a passkey or recovery codes" })).toBeVisible();
  await page.getByLabel("They join as").selectOption(role);
  await page.getByRole("button", { name: "Make invite link" }).click();
  const url = await page.getByLabel("Invite link").inputValue();
  await page.getByRole("button", { name: "Done" }).click();
  return url;
}

test("invite someone, share a room, and read about it in the log", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await startTeam(page, "Optics lab");

  // A room this browser already has moves into the team.
  await page.evaluate(async () => {
    const res = await fetch("/api/rooms/week3notes" + Date.now() + "/capabilities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const room = new URL(res.url).pathname.split("/")[3]!;
    const { edit } = (await res.json()) as { edit: string };
    localStorage.setItem("vimtex:roomAccess", JSON.stringify({ [room]: { edit } }));
    localStorage.setItem("vimtex:roomLibrary", JSON.stringify({ [room]: { title: "Week 3", openedAt: Date.now() } }));
  });
  await page.getByRole("button", { name: "Add a room you have" }).click();
  await expect(page.getByText("Every link you shared stops now")).toBeVisible();
  await page.getByRole("button", { name: "Add to the team" }).click();
  const list = page.getByRole("list", { name: "Rooms", exact: true });
  await expect(list.getByRole("link", { name: "Week 3" })).toHaveAttribute("href", /room=week3notes\d+&team=t/);

  await page.keyboard.press("Escape");
  await page.locator("h1").click();
  await page.keyboard.press("j");
  await expect(list.getByRole("link", { name: "Week 3" })).toBeFocused();
  await page.keyboard.press("/");
  await expect(page.getByLabel("Search rooms")).toBeFocused();
  await page.keyboard.type("ana nothing");
  await expect(page.getByRole("heading", { name: "No title, person or date matches" })).toBeVisible();

  // The invite says what it is for before anything happens, and leaves the address.
  const url = await invite(page, "guest");
  expect(url).toMatch(/\/join#t=t[a-f0-9]{20}&k=/);
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  await prepareApp(guest, {});
  await guest.goto(url);
  await expect(guest.getByRole("heading", { name: "Join Optics lab" })).toBeVisible();
  await expect(guest.getByText("You were invited as a guest")).toBeVisible();
  expect(new URL(guest.url()).hash).toBe("");
  await guest.getByLabel("Your name").fill("Gus Park");
  await guest.getByRole("button", { name: "Join the team" }).click();
  await expect(guest.getByText("Nobody has shared a room with you yet")).toBeVisible({ timeout: 20_000 });
  await expect(guest.getByRole("link", { name: "People" })).toHaveCount(0);

  // The same browser is told it is in already; another one, that the link is used.
  await guest.goto("about:blank");
  await guest.goto(url);
  await expect(guest.getByRole("heading", { name: "You’re already in Optics lab" })).toBeVisible();
  const lateContext = await browser.newContext();
  const late = await lateContext.newPage();
  await late.goto(url);
  await expect(late.getByText("This invite has already been used")).toBeVisible();
  await lateContext.close();

  // Share the room with the guest by name.
  await goTo(page, "Rooms");
  await page.getByRole("button", { name: "Details of Week 3" }).click();
  await page.getByLabel("Share with").selectOption({ label: "Gus Park (guest)" });
  await page.getByLabel("They can").selectOption("view");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("list", { name: "Who can open Week 3" })).toContainText("Shared by name");
  await guest.goto(page.url());
  await expect(guest.getByRole("link", { name: "Week 3" })).toBeVisible();

  // Taking the room out ends in a link that is shown once.
  await page.getByRole("button", { name: "Take out of the team" }).click();
  await page.getByRole("button", { name: "Take out", exact: true }).click();
  await expect(page.getByLabel("Edit link for “Week 3”")).toHaveValue(/\/\?room=week3notes\d+#edit=/);
  await expect(page.getByRole("heading", { name: "No rooms yet" })).toBeVisible();

  await goTo(page, "Activity");
  await expect(page.getByText("Ana Ruiz gave Gus Park view access to “Week 3”.")).toBeVisible();
  await page.getByLabel("About").selectOption("member");
  await expect(page.getByText("Gus Park joined as a guest.")).toBeVisible();
  await expect(page.getByText("gave Gus Park")).toHaveCount(0);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download as CSV" }).click(),
  ]);
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("Gus Park joined as a guest.");
  expect(csv).not.toContain(new URLSearchParams(new URL(url).hash.slice(1)).get("k")!);
  await guestContext.close();
});

test("roles, sign-in links, removal and settings", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await startTeam(page, "Proofs");
  const url = await invite(page, "member");
  const context = await browser.newContext();
  const ben = await context.newPage();
  await prepareApp(ben, { displayName: "Ben Okoro" });
  await ben.goto(url);
  await expect(ben.getByLabel("Your name")).toHaveValue("Ben Okoro");
  await ben.getByRole("button", { name: "Join the team" }).click();
  await ben.getByRole("button", { name: "New room" }).click({ timeout: 20_000 });
  await ben.getByLabel("Title").fill("Lemma 4");
  await ben.getByRole("button", { name: "Make and open" }).click();
  await ben.waitForURL(/\/\?room=r[a-f0-9]+&team=t[a-f0-9]{20}/);
  await ben.goto(page.url().replace("/people", "/rooms"));
  await expect(ben.getByRole("link", { name: "Lemma 4" })).toBeVisible();

  await goTo(page, "Settings");
  await page.getByLabel("Members can add rooms").selectOption("no");
  await expect(page.getByText("Only owners and admins can add rooms.")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await page.getByLabel("The most a room link may allow").selectOption("view");
  await page.getByRole("button", { name: "Change the rule" }).click();
  await expect(page.getByText("Nobody can edit without being in the team.")).toBeVisible();
  await ben.reload();
  await expect(ben.getByText("Only owners and admins can add rooms to this team.")).toBeVisible();
  await expect(ben.getByRole("button", { name: "New room" })).toHaveCount(0);

  await goTo(page, "People");
  await page.getByRole("button", { name: "Manage Ben Okoro" }).click();
  await page.getByRole("button", { name: "Make a sign-in link" }).click();
  const signIn = await page.getByLabel("Sign-in link for Ben Okoro").inputValue();
  const phoneContext = await browser.newContext();
  const phone = await phoneContext.newPage();
  await phone.goto(signIn);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect(phone.getByText("Only owners and admins can add rooms to this team.")).toBeVisible({ timeout: 20_000 });

  await page.getByLabel("Role", { exact: true }).selectOption("admin");
  await page.getByRole("button", { name: "Change role" }).click();
  await expect(page.getByText("Ben Okoro is now an admin.")).toBeVisible();
  await page.getByRole("button", { name: "Remove from team" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Ben Okoro was removed.")).toBeVisible();
  await phone.reload();
  await expect(phone.getByRole("heading", { name: /^Sign in to / })).toBeVisible();
  await Promise.all([context.close(), phoneContext.close()]);
});
