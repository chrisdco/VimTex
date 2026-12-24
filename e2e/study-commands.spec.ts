import { expect, test, type Page } from "@playwright/test";
import { insertMode, joinStudioRoom, openStudioChat } from "./helpers";

const PRACTICE = String.raw`Problem 1: Find \(\frac{d}{dx}\, x^3\).
Hint: Bring the power down, then lower it by one.
Answer: \(3x^2\)

Problem 2: Work out the area under \(y = x^2\) from 0 to 1.
Hint: Use the **power rule** for integrals.
Answer: Raise the power by one and divide by it:
\[ \int_0^1 x^2 \, dx = \left[\frac{x^3}{3}\right]_0^1 = \frac{1}{3} \]

Problem 3: Differentiate \(f(x) = (x^2 + 1)^5\) and say which rule you used.
Hint: There is a function inside another one.
Answer: By the chain rule:
\[ f'(x) = 5(x^2+1)^4 \cdot \frac{d}{dx}(x^2+1) = 5(x^2+1)^4 \cdot 2x = 10x(x^2+1)^4 = 10x\,(x^8 + 4x^6 + 6x^4 + 4x^2 + 1) \]
`;

/** Streams `reply` into the page a few letters at a time; no model is asked. */
async function streamReply(page: Page, reply: string, size = 6, delay = 15) {
  await page.addInitScript(
    ({ reply, size, delay }) => {
      const real = window.fetch.bind(window);
      const w = window as unknown as { asked: unknown[] };
      w.asked = [];
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith("/api/chat")) return real(input, init);
        w.asked.push(JSON.parse(String(init?.body)));
        let at = 0;
        const body = new ReadableStream({
          async pull(controller) {
            await new Promise((done) => setTimeout(done, at === 0 ? 700 : delay));
            if (at >= reply.length) return controller.close();
            controller.enqueue(new TextEncoder().encode(reply.slice(at, at + size)));
            at += size;
          },
        });
        return new Response(body, { headers: { "Content-Type": "text/plain" } });
      };
    },
    { reply, size, delay },
  );
}

/** A new room starts with a sample note. */
async function clearNote(page: Page) {
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("ggdG");
  await expect(editor).toHaveText("");
}

async function send(page: Page, text: string) {
  await openStudioChat(page);
  const chat = page.getByRole("complementary", { name: /room chat/i });
  await chat.getByPlaceholder(/message/i).fill(text);
  await chat.getByRole("button", { name: /send message/i }).click();
  return chat;
}

test("/practice shows problems with folded hints and answers", async ({ page, isMobile }) => {
  await streamReply(page, PRACTICE);
  await joinStudioRoom(page);
  const editor = page.locator(".cm-content");
  await clearNote(page);
  await insertMode(page);
  const note = String.raw`The power rule: \(\frac{d}{dx} x^n = n x^{n-1}\)`;
  await page.keyboard.insertText(note);
  const chat = await send(page, "/practice");
  await expect(chat.getByText("Writing practice problems from your page…")).toBeVisible();

  const problems = chat.locator(".vt-practice__problem");
  await expect(problems).toHaveCount(3);
  // The first problem is not drawn again while the rest arrives.
  const first = await problems.first().locator(".katex").first().elementHandle();
  await expect(chat.locator("[data-state=streaming] .vt-practice__fold")).not.toHaveCount(0);
  expect(await first!.evaluate((el) => el.isConnected)).toBe(true);
  await expect(chat.locator("[data-state=complete]")).toBeVisible({ timeout: 15_000 });

  await expect(chat.locator("details")).toHaveCount(6);
  await expect(chat.locator("details[open]")).toHaveCount(0);
  await expect(chat.getByText("Bring the power down")).toBeHidden();
  await problems.last().getByText("Answer", { exact: true }).click();
  await expect(chat.getByText("By the chain rule:")).toBeVisible();
  await expect(problems.last().locator("details[open] .katex-display")).toBeVisible();

  // A long equation scrolls in its own box, not the chat.
  const list = chat.locator(".vt-chat-list");
  expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(editor).toContainText("The power rule");
  const asked = await page.evaluate(() => (window as unknown as { asked: Array<{ mode: string; instruction: string }> }).asked);
  expect(asked[0]!.mode).toBe("ask");
  expect(asked[0]!.instruction).toContain("Problem 1:");

  if (process.env.PRACTICE_SHOTS) {
    const name = isMobile ? "phone" : "desktop";
    const shot = (part: string) =>
      page.screenshot({ path: `${process.env.PRACTICE_SHOTS}/practice-${name}${part}.png` });
    await problems.last().evaluate((el) => el.scrollIntoView({ block: "start" }));
    if (isMobile) await problems.last().locator("details").last().evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot("-answer");
    await problems.first().getByText("Hint", { exact: true }).click();
    await problems.first().evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot("");
  }
});

test("scrolling up while an answer arrives is left alone", async ({ page, isMobile }) => {
  test.skip(isMobile, "Uses the mouse wheel");
  await streamReply(page, "A line of the answer.\n\n".repeat(120), 24, 25);
  await joinStudioRoom(page);
  const chat = await send(page, "@vimothy explain");
  const list = chat.locator(".vt-chat-list");
  const fromEnd = () => list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  // Polled: a new line can land just before the list follows it.
  await expect.poll(fromEnd).toBeLessThan(48);
  await list.hover();
  await page.mouse.wheel(0, -30);
  await page.waitForTimeout(150);
  const at = await list.evaluate((el) => el.scrollTop);
  await page.waitForTimeout(500);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(at);
  await chat.getByRole("button", { name: /latest messages/i }).click();
  await expect.poll(fromEnd).toBeLessThan(48);
});

test("/practice on an empty note says what to do", async ({ page, isMobile }) => {
  test.skip(isMobile, "Same on a phone");
  await streamReply(page, PRACTICE);
  await joinStudioRoom(page);
  await clearNote(page);
  const chat = await send(page, "/practice");
  await expect(chat.getByText(/this note is still empty/i)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { asked: unknown[] }).asked.length)).toBe(0);
});
