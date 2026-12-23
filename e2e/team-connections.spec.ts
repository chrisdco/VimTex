import { expect, test } from "@playwright/test";
import { prepareApp } from "./helpers";

const HEADER = { "x-vimtex-team": "1" };

test("an admin makes a token, uses it, revokes it, and sets up a webhook and MCP", async ({
  page,
  playwright,
  baseURL,
}) => {
  await prepareApp(page);
  const made = await page.request.post("/api/teams", {
    headers: HEADER,
    data: { name: "Topology group", myName: "Maren Holt" },
  });
  const team = (await made.json()) as { id: string };
  const api = `/api/teams/${team.id}`;
  await page.goto(`/team/${team.id}/connections`);
  await expect(page.getByRole("heading", { name: "Connections" })).toBeVisible({ timeout: 30_000 });

  // A token: made here, shown once, used from somewhere without a cookie.
  await page.getByRole("button", { name: "New token" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Nightly backup");
  await page.getByLabel("Read notes").check();
  await expect(page.getByText("this token can read every note")).toBeVisible();
  await page.getByLabel("Add rooms").check();
  await page.getByRole("button", { name: "Make token" }).click();
  const token = await page.getByLabel("Your new token").inputValue();
  expect(token).toMatch(/^vtx_/);
  await page.getByRole("button", { name: "I have copied it" }).click();
  await expect(page.getByText(token)).toHaveCount(0);

  const script = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { authorization: `Bearer ${token}` },
  });
  const added = await script.post(`${api}/rooms`, { data: { title: "Knots", text: "# Knots" } });
  expect(added.status()).toBe(201);
  const { room } = (await added.json()) as { room: { id: string } };
  expect((await (await script.get(`${api}/rooms/${room.id}/text`)).json()).text).toBe("# Knots");
  expect((await script.post(`${api}/invites`, { data: { role: "admin" } })).status()).toBe(403);

  // A webhook: a private address is refused, and a failed test says why.
  await page.getByRole("button", { name: "New webhook" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Lab bot");
  await page.getByRole("textbox", { name: "Address" }).fill("https://192.168.1.10/hook");
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "public name" })).toBeVisible();
  await page.getByRole("textbox", { name: "Address" }).fill("https://hooks.nowhere.invalid/hook");
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.getByLabel("Signing secret for Lab bot")).toHaveValue(/^whsec_/);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Send a test" }).click();
  await expect(page.getByText("Failed after 1 try. Could not connect.")).toBeVisible();

  // MCP is off until someone turns it on.
  await expect(page.getByLabel("MCP settings")).toHaveCount(0);
  await page.getByLabel("Let AI tools read with a token").click();
  await expect(page.getByLabel("MCP settings")).toContainText(`${api}/mcp`);

  await page.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("button", { name: "Revoke Nightly backup" }).click();
  await expect(page.getByText("No tokens yet.")).toBeVisible();
  expect((await script.get(`${api}/rooms`)).status()).toBe(401);
  await script.dispose();

  const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(width).toBeLessThanOrEqual(0);
});
