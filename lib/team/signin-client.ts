/** The browser's half of signing in: asks the device, and says what went wrong in plain words. */
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { teamFetch } from "@/lib/team/client";

/** Names set by the browser, not by us: see "Exceptions" in the WebAuthn spec. */
function explain(err: unknown): Error {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "AbortError") {
    return new Error("No passkey was used. The request was closed or took too long.");
  }
  if (name === "InvalidStateError") return new Error("This device already has a passkey for you in this team.");
  if (name === "SecurityError") return new Error("Passkeys don’t work at this web address.");
  return err instanceof Error ? err : new Error("The passkey didn’t work.");
}

export async function addPasskey(teamId: string, name: string): Promise<void> {
  type Options = Parameters<typeof startRegistration>[0]["optionsJSON"];
  const optionsJSON = await teamFetch<Options>(teamId, "/passkeys/options", { method: "POST" });
  const response = await startRegistration({ optionsJSON }).catch((err) => Promise.reject(explain(err)));
  await teamFetch(teamId, "/passkeys", { method: "POST", body: { name, response } });
}

export async function signInWithPasskey(teamId: string): Promise<void> {
  type Options = Parameters<typeof startAuthentication>[0]["optionsJSON"];
  const optionsJSON = await teamFetch<Options>(teamId, "/sign-in/passkey/options", { method: "POST" });
  const response = await startAuthentication({ optionsJSON }).catch((err) => Promise.reject(explain(err)));
  await teamFetch(teamId, "/sign-in/passkey", { method: "POST", body: { response } });
}

/** Leaves for the team's sign-in service. `link` ties the account there to who you are here. */
export async function goToSso(
  teamId: string,
  options: { link?: boolean; back?: "you" | "settings" } = {},
): Promise<void> {
  const { url } = await teamFetch<{ url: string }>(teamId, "/sso/start", { method: "POST", body: options });
  window.location.assign(url);
  // Keeps the button busy until the page is gone.
  await new Promise(() => {});
}
