import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { joinStudioRoom } from "./helpers";

async function openPreferences(page: Page) {
  await page
    .locator(".vt-studio-dock")
    .getByRole("button", { name: /preferences/i })
    .click();
  const prefs = page.getByRole("dialog", { name: /preferences/i });
  await expect(prefs).toBeVisible();
  return prefs;
}

test("find a setting, save the settings, reset them and load them back", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await joinStudioRoom(page);
  let prefs = await openPreferences(page);

  // The dialog opens on Workspace; this setting lives under Editor.
  const search = prefs.getByRole("searchbox", { name: "Find a setting" });
  await search.fill("relative numbers");
  const numbers = prefs.getByRole("group", { name: "Relative line numbers" });
  await expect(numbers).toBeVisible();
  await expect(prefs.getByText("Workspace style")).toHaveCount(0);
  await numbers.getByRole("button", { name: "Off" }).click();
  await search.fill("zzz");
  await expect(prefs.getByText("No setting matches")).toBeVisible();
  await search.press("Escape");
  await expect(prefs.getByText("Workspace style")).toBeVisible();

  await search.fill("your settings");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    prefs.getByRole("button", { name: "Save to a file" }).click(),
  ]);
  const saved = await readFile((await download.path())!, "utf8");
  expect(JSON.parse(saved).values["vimtex:relativeLineNumbers"]).toBe("0");
  expect(saved).not.toContain("roomAccess");

  const stored = () =>
    page.evaluate(() => localStorage.getItem("vimtex:relativeLineNumbers"));
  await prefs.getByRole("button", { name: "Reset all…" }).click();
  await Promise.all([
    page.waitForEvent("load"),
    prefs.getByRole("button", { name: "Reset settings" }).click(),
  ]);
  await expect(page.locator(".vt-studio-dock")).toBeVisible({ timeout: 20_000 });
  await expect.poll(stored).not.toBe("0");

  prefs = await openPreferences(page);
  await prefs.getByLabel("Settings file").setInputFiles({
    name: "settings.json",
    mimeType: "application/json",
    buffer: Buffer.from(saved),
  });
  await Promise.all([
    page.waitForEvent("load"),
    prefs.getByRole("button", { name: "Use this file" }).click(),
  ]);
  await expect(page.locator(".vt-studio-dock")).toBeVisible({ timeout: 20_000 });
  await expect.poll(stored).toBe("0");
});
