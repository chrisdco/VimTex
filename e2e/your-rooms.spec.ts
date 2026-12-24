import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

async function readDownload(page: Page, click: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  return readFile((await download.path())!, "utf8");
}

test("make a room from a template, manage it, and move it to another browser", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await prepareApp(page, { displayName: "Tester" });
  await page.goto("/rooms");
  await expect(page.getByRole("heading", { name: "No rooms yet" })).toBeVisible();

  await page.getByRole("button", { name: "From a template" }).click();
  await page
    .getByRole("dialog", { name: "New sheet" })
    .getByRole("button", { name: /homework/i })
    .click();
  const fill = page.getByRole("dialog");
  await fill.getByLabel(/course/i).fill("Optics");
  await fill.getByRole("button", { name: /create|start|open|use/i }).click();
  await expect(page.locator(".cm-content")).toContainText("Optics", {
    timeout: 45_000,
  });
  const key = new URL(page.url()).hash.replace("#edit=", "");
  expect(key.length).toBeGreaterThan(8);

  // The title is remembered shortly after the note loads.
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("vimtex:roomLibrary")))
    .toContain("Homework");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Room menu" }).click();
  await page.getByRole("menuitem", { name: /your rooms/i }).click();
  await expect(page).toHaveURL(/\/rooms$/);

  const list = page.getByRole("list", { name: "Rooms" });
  await expect(list.getByRole("link", { name: "Homework" })).toBeVisible();
  await expect(list).toContainText("Can edit");

  await page.getByRole("button", { name: "Rename Homework" }).click();
  await page.getByLabel("Private name for Homework").fill("Week 3");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Pin Week 3" }).click();
  await expect(page.getByRole("button", { name: "Pin Week 3" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.getByRole("searchbox", { name: "Search rooms" }).fill("nothing");
  await expect(page.getByText("No room matches")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();

  await page.getByRole("button", { name: "Forget Week 3" }).click();
  await expect(page.getByRole("heading", { name: "No rooms yet" })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(key);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list.getByRole("link", { name: "Week 3" })).toBeVisible();

  await page.getByLabel("Select Week 3").check();
  const csv = await readDownload(page, () =>
    page.getByRole("button", { name: "Export list (no keys)" }).click(),
  );
  expect(csv).toContain("Week 3");
  expect(csv).not.toContain(key);

  await page.getByRole("button", { name: "Move to another browser" }).click();
  // Encrypted unless the person turns it off.
  const saveSealed = page.getByRole("button", { name: "Download encrypted file" });
  await expect(saveSealed).toBeDisabled();
  await page.getByLabel("Passphrase", { exact: true }).fill("quiet green lamp");
  await page.getByLabel("Passphrase again").fill("quiet green lamb");
  await expect(page.getByText("The two passphrases are not the same.")).toBeVisible();
  await expect(saveSealed).toBeDisabled();
  await page.getByLabel("Passphrase again").fill("quiet green lamp");
  const sealed = await readDownload(page, () => saveSealed.click());
  expect(sealed).not.toContain(key);
  expect(sealed).not.toContain("Week 3");

  await page.getByLabel("Protect the file with a passphrase").uncheck();
  const save = page.getByRole("button", { name: "Download file with keys" });
  await expect(save).toBeDisabled();
  await page.getByLabel(/i understand/i).check();
  const moved = await readDownload(page, () => save.click());
  expect(moved).toContain(key);

  const other = await browser.newContext();
  const second = await other.newPage();
  second.on("request", (request) => requests.push(request.url()));
  await prepareApp(second, { displayName: "Other" });
  await second.goto("/rooms");
  await second.getByRole("button", { name: "Move to another browser" }).click();
  const input = second.getByLabel("Rooms file");
  const upload = (text: string) =>
    input.setInputFiles({
      name: "rooms.json",
      mimeType: "application/json",
      buffer: Buffer.from(text),
    });
  await upload(moved.replace('"rooms"', '"extra": 1, "rooms"'));
  await expect(second.getByRole("alert").filter({ hasText: "Nothing was added" })).toBeVisible();
  await upload(moved);
  await expect(second.getByText("1 room new here")).toBeVisible();

  await upload(sealed);
  const passphrase = second.getByLabel("Passphrase for this file");
  await passphrase.fill("quiet green lamb");
  await second.getByRole("button", { name: "Open file" }).click();
  await expect(second.getByRole("alert").filter({ hasText: "did not open" })).toBeVisible();
  await passphrase.fill("quiet green lamp");
  await second.getByRole("button", { name: "Open file" }).click();
  await expect(second.getByText("1 room new here")).toBeVisible();
  await second.getByRole("button", { name: "Add to this browser" }).click();
  await second.getByRole("link", { name: "Week 3" }).click();
  await expect(second.locator(".cm-content")).toContainText("Optics", {
    timeout: 45_000,
  });
  expect(new URL(second.url()).hash).toBe(`#edit=${key}`);

  // "Clear" in the menu forgets every key, so it asks first.
  await second.keyboard.press("Escape");
  await second.getByRole("button", { name: "Room menu" }).click();
  await second.getByRole("button", { name: "Clear", exact: true }).click();
  const stored = () =>
    second.evaluate(() => localStorage.getItem("vimtex:roomAccess"));
  await expect(second.getByRole("alertdialog")).toBeVisible();
  expect(await stored()).toContain(key);
  await second.getByRole("button", { name: "Forget all" }).click();
  await expect.poll(stored).toBeNull();

  // The page itself never puts a key in an address the server sees.
  expect(requests.filter((url) => url.includes(key))).toEqual([]);
  await other.close();
});
