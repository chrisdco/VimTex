import { expect, test, type Page } from "@playwright/test";
import { CLIENT, startFakeOidc } from "../scripts/fake-oidc.mjs";
import { prepareApp } from "./helpers";

// Passkeys need a site name, so these tests use localhost, not 127.0.0.1.
test.use({ baseURL: `http://localhost:${process.env.PLAYWRIGHT_PORT ?? 3001}` });

/** Chromium's own pretend fingerprint reader. */
async function addAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}

async function startTeam(page: Page) {
  await prepareApp(page);
  await page.goto("/team");
  await page.getByLabel("Team name").fill("Reading group");
  await page.getByLabel("Your name").fill("Ada Lund");
  await page.getByRole("button", { name: "Make the team" }).click();
  await page.waitForURL(/\/team\/t[a-f0-9]+\/rooms/);
  return new URL(page.url()).pathname.replace("/rooms", "");
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("group").getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Reading group" })).toBeVisible();
}

test("a passkey and a recovery code both bring you back", async ({ page }) => {
  const { cdp, authenticatorId } = await addAuthenticator(page);
  const team = await startTeam(page);
  await page.goto(`${team}/you`);
  await expect(page.getByText("you can’t get back in by yourself")).toBeVisible();

  await page.getByLabel("Name for a new passkey").fill("Work laptop");
  await page.getByRole("button", { name: "Add a passkey" }).click();
  const passkeys = page.getByRole("list", { name: "Passkeys" });
  await expect(passkeys).toContainText("Work laptop");
  await expect(page.getByText("You have one way back in.")).toBeVisible();

  await page.getByRole("button", { name: "Remove Work laptop" }).click();
  await page.getByRole("button", { name: "Remove passkey" }).click();
  await expect(page.getByText("This is your last way in.")).toBeVisible();

  await page.getByRole("button", { name: "Make 10 recovery codes" }).click();
  const codes = page.getByRole("list", { name: "Recovery codes" }).getByRole("listitem");
  await expect(codes).toHaveCount(10);
  const code = await codes.first().innerText();
  await page.getByRole("button", { name: "I have saved them" }).click();
  await expect(page.getByText("10 of 10 codes left")).toBeVisible();
  await expect(page.getByText("You have one way back in.")).toBeHidden();

  await signOut(page);
  await page.getByRole("button", { name: "Use a passkey" }).click();
  await expect(passkeys).toContainText("Last used");

  // Someone who stops the request gets a sentence, not a stuck button.
  await signOut(page);
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
  await page.getByRole("button", { name: "Use a recovery code" }).click();
  await page.getByLabel("Recovery code").fill("wrong");
  await page.getByRole("button", { name: "Sign in with this code" }).click();
  await expect(page.getByText("That code is not right, or it has been used.")).toBeVisible();
  await page.getByLabel("Recovery code").fill(code.toUpperCase());
  await page.getByRole("button", { name: "Sign in with this code" }).click();
  await expect(page.getByText("9 of 10 codes left")).toBeVisible();
});

test("an admin tests the team's own sign-in, requires it, and a member links up", async ({ page, browser, baseURL }) => {
  const service = await startFakeOidc(5339);
  try {
    const team = await startTeam(page);
    const api = (path: string, body: object) =>
      page.evaluate(
        async ([url, json]) => {
          const headers = { "x-vimtex-team": "1", "content-type": "application/json" };
          return (await fetch(url!, { method: "POST", headers, body: json })).json();
        },
        [`/api/teams/${team.split("/")[2]}${path}`, JSON.stringify(body)],
      );
    await api("/recovery-codes", {});
    const invite = await api("/invites", { role: "member" });

    await page.goto(`${team}/settings`);
    await page.getByRole("button", { name: "Connect a sign-in service" }).click();
    await page.getByLabel("Name on the button").fill("University login");
    await page.getByLabel("Issuer address").fill(service.issuer);
    await page.getByLabel("Client ID").fill(CLIENT.clientId);
    await page.getByLabel("Client secret").fill(CLIENT.clientSecret);
    await page.getByRole("button", { name: "Save, then test" }).click();
    await expect(page.getByText("To require it, test it yourself")).toBeVisible();
    await page.getByRole("button", { name: "Test it yourself" }).click();
    await expect(page.getByText("It works. You signed in with University login")).toBeVisible();
    expect(page.url()).not.toContain("sso=");
    await page.getByRole("button", { name: "Require it" }).click();
    await page.getByRole("button", { name: "Require University login" }).click();
    await expect(page.getByText("University login is required")).toBeVisible();

    service.user = { sub: "u-2", name: "Bo Berg" };
    const context = await browser.newContext({ baseURL });
    const bo = await context.newPage();
    await prepareApp(bo);
    await bo.goto(team);
    await expect(bo.getByRole("button", { name: "Continue with University login" })).toBeVisible();
    await bo.request.post(`/api/teams/${team.split("/")[2]}/join`, {
      headers: { "x-vimtex-team": "1" },
      data: { token: invite.token, name: "Bo" },
    });
    await bo.reload();
    await expect(bo.getByRole("heading", { name: "One more step, Bo" })).toBeVisible();
    await bo.getByRole("button", { name: "Continue with University login" }).click();
    await bo.waitForURL(`**${team}/rooms`);
    await bo.goto(`${team}/you`);
    await expect(bo.getByText("This team requires it, so it stays linked.")).toBeVisible();
    await context.close();
  } finally {
    await service.stop();
  }
});
