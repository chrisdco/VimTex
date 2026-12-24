import { expect, test, type Page } from "@playwright/test";
import { editorDocText, prepareApp } from "./helpers";

/** Types into a real room the way someone taking notes does. */
async function openNote(
  page: Page,
  opts: { mode?: "vim" | "standard"; text?: string } = {},
) {
  const mode = opts.mode ?? "vim";
  await prepareApp(page, { displayName: "Writer", editorMode: mode });
  await page.addInitScript(() => localStorage.setItem("vimtex:viewMode", "split"));
  await page.goto(`/?room=feel-${Date.now().toString(16)}`, {
    waitUntil: "domcontentloaded",
  });
  const content = page.locator(".cm-content");
  await expect(content).toContainText("VimTex", { timeout: 20_000 });
  await expect(page.locator(".latex-preview h1")).toBeVisible();
  await content.click();
  await page.keyboard.press("ControlOrMeta+a");
  if (mode === "vim") {
    await page.keyboard.press("Escape");
    await page.keyboard.type("ggdGi");
  } else {
    await page.keyboard.press("Delete");
  }
  await expect(page.locator(".latex-preview")).toHaveText("");
  if (opts.text) {
    await page.evaluate((text) => navigator.clipboard.writeText(text), opts.text);
    await page.keyboard.press("ControlOrMeta+v");
    // The caret is at the end, so the last words are on screen.
    await expect(content).toContainText(opts.text.trim().slice(-12));
    await expect(page.locator(".latex-preview")).not.toHaveText("");
  }
}

const type = (page: Page, text: string) => page.keyboard.type(text, { delay: 45 });

/** Counts what a writer would see flash, on every frame. */
async function watch(page: Page) {
  await page.evaluate(() => {
    const seen = { errors: 0, heights: new Set<number>(), on: true };
    (window as never as { seen: typeof seen }).seen = seen;
    const tick = () => {
      if (!seen.on) return;
      const preview = document.querySelector(".latex-preview")!;
      const strip = document.querySelector(".vt-studio-diag");
      const raw = /\\begin|\\\[/.test(
        [...preview.querySelectorAll("p")].map((p) => p.textContent).join(),
      );
      if (strip || raw || preview.querySelector(".math-error")) seen.errors += 1;
      seen.heights.add(document.querySelector(".cm-editor")!.clientHeight);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return () =>
    page.evaluate(() => {
      const { seen } = window as never as {
        seen: { errors: number; heights: Set<number>; on: boolean };
      };
      seen.on = false;
      return { errorFrames: seen.errors, heights: seen.heights.size };
    });
}

test.describe("Writing maths live", () => {
  test("an equation draws as it is typed and never flashes an error", async ({
    page,
  }) => {
    await openNote(page);
    const stop = await watch(page);
    await type(page, "Then\n\\[\n\\begin{aligned}\nx &= \\frac{1}{2} \\\\\n&= 4\\lam");
    const preview = page.locator(".latex-preview");
    await expect(preview.locator(".katex-display .mfrac")).toBeVisible();
    await type(page, "bda\n\\end{aligned}\n\\]\n");
    await expect(preview.locator(".katex-display")).toContainText("λ");
    expect(await stop()).toEqual({ errorFrames: 0, heights: 1 });
  });

  test("$x^2$ draws an equation and prices stay text", async ({ page }) => {
    await openNote(page);
    const stop = await watch(page);
    await type(page, "costs $5 and $10");
    const preview = page.locator(".latex-preview");
    await expect(preview).toHaveText("costs $5 and $10");
    await expect(preview.locator(".katex")).toHaveCount(0);
    await expect(page.locator(".cm-latexMathDelim")).toHaveCount(0);

    await type(page, "\nso $x^2$ and\n$$\\frac{1}{2}$$\n");
    await expect(preview.locator('[data-tex="x^2"] .katex')).toHaveCount(1);
    await expect(preview.locator(".katex-display .mfrac")).toBeVisible();
    await expect(preview).not.toContainText("$x");
    await expect(page.locator(".cm-latexMathDelim")).toHaveText(["$", "$", "$$", "$$"]);
    expect((await stop()).errorFrames).toBe(0);
    await expect.poll(() => editorDocText(page)).toContain("so $x^2$ and");
  });

  test("a real mistake is named in plain words once you move on", async ({
    page,
  }) => {
    await openNote(page);
    await type(page, "\\(\\lamda\\) is wrong\n");
    const strip = page.getByRole("region", { name: "Math diagnostics" });
    await expect(strip).toContainText("\\lamda is not a command here");
    await expect(strip).not.toContainText("KaTeX");
  });

  test("Tab moves through a matrix and never leaves the note", async ({
    page,
  }) => {
    await openNote(page);
    await type(page, "a");
    await page.keyboard.press("Tab");
    await type(page, "b\n\\[\n\\begin{pmatrix}\n1");
    await page.keyboard.press("Tab");
    await type(page, "2 \\\\\n3");
    await page.keyboard.press("Tab");
    await type(page, "4");
    await page.keyboard.press("Tab");
    await type(page, "5");
    await expect
      .poll(() => page.locator(".cm-line").allInnerTexts())
      .toEqual(["a  b", "\\[", "\\begin{pmatrix}", "1 & 2 \\\\", "3 & 4 \\\\", "5"]);
  });

  test("Enter after a finished command is a new line", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name === "mobile",
      "Emulated Android drops Enter when the next key follows within 5 ms",
    );
    await openNote(page);
    await type(page, "\\in");
    await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
    await page.keyboard.press("Enter");
    await type(page, "next");
    await expect
      .poll(() => page.locator(".cm-line").allInnerTexts())
      .toEqual(["\\in", "next"]);
  });

  test("one Esc leaves insert mode from inside a snippet", async ({ page }) => {
    await openNote(page);
    await type(page, "\\frac");
    await page.keyboard.press("Tab");
    await type(page, "1");
    await page.keyboard.press("Escape");
    await type(page, "x");
    await expect.poll(() => editorDocText(page)).toBe("\\frac{}{}");
  });

  test("Vim undoes an insert whole, but never more than a line", async ({
    page,
  }) => {
    await openNote(page);
    await type(page, "one\ntwo");
    await page.waitForTimeout(700);
    await type(page, " three");
    await page.keyboard.press("Escape");
    await page.keyboard.press("u");
    await expect.poll(() => editorDocText(page)).toBe("one");
  });

  test("pasted $ maths becomes the note's own, and undo gives it back", async ({
    page,
  }) => {
    const text = "Roots of $x^2 = 1$ cost $5 and $6.";
    await openNote(page, { mode: "standard", text });
    await expect
      .poll(() => editorDocText(page))
      .toBe("Roots of \\(x^2 = 1\\) cost $5 and $6.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => editorDocText(page)).toBe(text);
  });

  test("the preview keeps the caret's equation in view, and lets you read", async ({
    page,
  }) => {
    const text = Array.from(
      { length: 60 },
      (_, i) => `## Part ${i + 1}\n\nText\n\n\\[ x_{${i + 1}} = \\frac{1}{2} \\]\n`,
    ).join("\n");
    await openNote(page, { text });
    const inView = (n: number) =>
      page.evaluate((n) => {
        const pane = document.querySelector(".latex-preview")!;
        const el = pane.querySelector(`[data-tex^="x_{${n}} "]`);
        if (!el) return false;
        const box = el.getBoundingClientRect();
        const clip = pane.getBoundingClientRect();
        return box.top >= clip.top && box.bottom <= clip.bottom;
      }, n);
    await page.keyboard.press("Escape");
    await page.keyboard.type("/Part 30");
    await page.keyboard.press("Enter");
    await expect.poll(() => inView(30)).toBe(true);

    // Reading further up stays put while the caret stays on its line.
    await page.locator(".latex-preview").evaluate((pane) => {
      pane.dispatchEvent(new WheelEvent("wheel", { deltaY: -9_000 }));
      pane.scrollTop = 0;
    });
    await type(page, "ll");
    await page.waitForTimeout(300);
    expect(await inView(1)).toBe(true);
    await type(page, "jj");
    await expect.poll(() => inView(30)).toBe(true);
  });
});
