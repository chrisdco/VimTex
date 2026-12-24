import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

const HEADERS = { "x-vimtex-team": "1" };

/** A team with a few rooms, signed in as its owner in this page's browser. */
async function newTeam(page: Page, titles: string[]) {
  await prepareApp(page, { displayName: "Ada Moss" });
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const call = async (method: string, url: string, data?: object) => {
    const res = await page.request.fetch(`${origin}${url}`, { method, headers: HEADERS, data });
    expect(res.ok(), `${method} ${url}: ${res.status()}`).toBe(true);
    return res.json();
  };
  const team = await call("POST", "/api/teams", { name: "Analysis group", myName: "Ada Moss" });
  const rooms: string[] = [];
  for (const [i, title] of titles.entries()) {
    const id = `data${Date.now().toString(16)}${i}`;
    const { edit } = await call("POST", `/api/rooms/${id}/capabilities`, {});
    await page.request.post(`${origin}/api/rooms/${id}/snapshots`, {
      headers: { "x-vimtex-edit": edit },
      data: { label: "First draft", text: `# ${title}\n\n\\(a^2 + b^2\\)\n` },
    });
    await call("POST", `/api/teams/${team.id}/rooms`, { roomId: id, title, edit });
    rooms.push(id);
  }
  return { id: team.id as string, rooms, call };
}

test("limits, export, trash and the unused rooms rule on one page", async ({ page }) => {
  const team = await newTeam(page, ["Homework 3", "Fourier notes"]);
  await team.call("POST", `/api/teams/${team.id}/rooms/${team.rooms[0]}/trash`);
  await page.goto(`/team/${team.id}/usage`);
  await expect(page.getByText("1 of 1,000")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export everything" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Analysis group \d{4}-\d\d-\d\d\.zip$/);
  const listing = execFileSync("unzip", ["-l", (await file.path())!], { encoding: "utf8" });
  for (const name of ["notes/Fourier notes.tex", "trash/Homework 3.tex", "people.json", "activity.json", "README.txt"]) {
    expect(listing).toContain(name);
  }
  await expect(page.getByText(/Saved Analysis group .* with 2 rooms\./)).toBeVisible();

  await page.getByRole("button", { name: "Restore Homework 3" }).click();
  await expect(page.getByText("The trash is empty.")).toBeVisible();
  await expect(page.getByText("2 of 1,000")).toBeVisible();

  await page.getByLabel("Move rooms to trash after").selectOption("90");
  await expect(page.getByText("If you turn it on, no room would be due")).toBeVisible();
  await page.getByRole("button", { name: "Turn on this rule" }).click();
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(page.getByText(/The rule is on: .* 90 days/)).toBeVisible();
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText(/The rule is off/)).toBeVisible();

  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});

test("deleting a team asks for its name, tells everyone, and can be undone", async ({ page }) => {
  const team = await newTeam(page, []);
  await page.goto(`/team/${team.id}/settings`);
  await page.getByRole("button", { name: /^Delete this team/ }).click();
  const confirm = page.getByRole("button", { name: "Delete in 7 days" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/Type the team's name/).fill("Analysis group");
  await confirm.click();
  await expect(page.getByText(/This team will be deleted on/)).toBeVisible();
  await page.goto(`/team/${team.id}/rooms`);
  await expect(page.getByText(/This team will be deleted on/)).toBeVisible();
  await page.getByRole("button", { name: "Keep this team" }).click();
  await expect(page.getByText(/This team will be deleted on/)).toHaveCount(0);
});
