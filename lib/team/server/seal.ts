/** For the few secrets the team must be able to read again, such as an address with a key in it. */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { TeamContext } from "./types.ts";

type Keys = Pick<TeamContext, "secret" | "teamId">;
const keyFor = (ctx: Keys) =>
  createHmac("sha256", ctx.secret).update(`team seal ${ctx.teamId}`).digest();

/** AES-256-GCM: what comes back is exactly what went in, or an error. */
export function seal(ctx: Keys, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(ctx), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

export function unseal(ctx: Keys, sealed: string): string {
  const raw = Buffer.from(sealed, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", keyFor(ctx), raw.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}
