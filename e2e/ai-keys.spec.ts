import { expect, test } from "@playwright/test";
import { joinStudioRoom, openStudioChat } from "./helpers";

test.describe("Own AI keys", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop layout only");

  test("add a Groq key, test it, and its models open up", async ({ page }) => {
    const sent: unknown[] = [];
    let works = false;
    await page.route("**/api/chat/test", (route) => {
      sent.push(route.request().postDataJSON());
      return works
        ? route.fulfill({ json: { ok: true } })
        : route.fulfill({ status: 502, json: { error: "That key was refused." } });
    });
    await joinStudioRoom(page);
    await openStudioChat(page);
    await page.getByRole("button", { name: /^Model: / }).click();
    const menu = page.getByRole("listbox", { name: "AI model" });
    const groq = menu.getByRole("option", { name: "GPT-OSS 120B" });
    await expect(groq).toBeDisabled();

    await menu.getByRole("button", { name: "Add Groq key" }).click();
    await expect(menu.getByRole("link", { name: "Get a key" })).toHaveAttribute(
      "href",
      "https://console.groq.com/keys",
    );
    await menu.getByPlaceholder("gsk_…").fill("gsk_mine");
    await menu.getByRole("button", { name: "Save" }).click();
    await expect(groq).toBeEnabled();

    const button = menu.getByRole("button", { name: "Test Groq key" });
    await button.click();
    await expect(menu.getByText("That key was refused.")).toBeVisible();
    works = true;
    await button.click();
    await expect(menu.getByText("Groq key works.")).toBeVisible();
    expect(sent.at(-1)).toEqual({ backend: "groq", apiKey: "gsk_mine" });
    await menu.screenshot({ path: test.info().outputPath("keys.png") });
  });

  test("the test route wants a real service and a key", async ({ request }) => {
    for (const data of [{}, { backend: "groq" }, { backend: "elsewhere", apiKey: "x" }, null]) {
      const res = await request.post("/api/chat/test", { data });
      expect(res.status()).toBe(400);
    }
  });
});
