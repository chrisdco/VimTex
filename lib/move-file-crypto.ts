/**
 * Passphrase encryption for the "Move to another browser" file.
 *
 * PBKDF2-SHA-256 turns the passphrase into an AES-256-GCM key. Every header
 * field is authenticated with the data, so a changed file does not open.
 * The passphrase is never stored; without it the file cannot be read.
 */

import { MAX_MOVE_FILE_BYTES } from "./room-library.ts";

const FORMAT = "vimtex-rooms-encrypted";
const VERSION = 1;
const KDF = "PBKDF2-SHA-256";
const CIPHER = "AES-256-GCM";
/** OWASP's minimum for PBKDF2-SHA-256. */
const ITERATIONS = 600_000;
/** A file may ask for more work than we use, but not enough to freeze a phone. */
const MAX_ITERATIONS = 2_000_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
export const MIN_PASSPHRASE = 12;
/** Base64 makes the data a third larger; the rest is the header. */
export const MAX_ENCRYPTED_FILE_BYTES =
  Math.ceil((MAX_MOVE_FILE_BYTES * 4) / 3) + 2_000;

type Header = {
  format: typeof FORMAT;
  version: typeof VERSION;
  kdf: typeof KDF;
  iterations: number;
  cipher: typeof CIPHER;
  salt: string;
  iv: string;
};
export type EncryptedMoveFile = Header & { data: string };

/** Browsers only offer this on https (and on localhost). */
export function canEncrypt(): boolean {
  return Boolean(globalThis.crypto?.subtle);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In pieces: a call with a million arguments overflows the stack.
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

/** Null unless the text is the one exact base64 form of some bytes. */
function fromBase64(text: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof text !== "string") return null;
  try {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return toBase64(bytes) === text ? bytes : null;
  } catch {
    return null;
  }
}

/** The header in one fixed order, whatever order the file has it in. */
function headerBytes(h: Header): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    JSON.stringify([
      h.format,
      h.version,
      h.kdf,
      h.iterations,
      h.cipher,
      h.salt,
      h.iv,
    ]),
  );
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    // The same accented letter can be typed as different characters.
    new TextEncoder().encode(passphrase.normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptMoveFile(
  text: string,
  passphrase: string,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const header: Header = {
    format: FORMAT,
    version: VERSION,
    kdf: KDF,
    iterations: ITERATIONS,
    cipher: CIPHER,
    salt: toBase64(salt),
    iv: toBase64(iv),
  };
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: headerBytes(header) },
    await deriveKey(passphrase, salt, ITERATIONS),
    new TextEncoder().encode(text),
  );
  return JSON.stringify(
    { ...header, data: toBase64(new Uint8Array(data)) },
    null,
    2,
  );
}

export type EncryptedParseResult =
  | { kind: "encrypted"; file: EncryptedMoveFile }
  | { kind: "error"; error: string }
  /** Not this format; it may still be a plain rooms file. */
  | { kind: "other" };

const FIELDS =
  "cipher,data,format,iterations,iv,kdf,salt,version";

/** Checks everything that can be checked before doing any slow work. */
export function parseEncryptedMoveFile(text: string): EncryptedParseResult {
  const fail = (error: string) => ({ kind: "error" as const, error });
  if (text.length > MAX_ENCRYPTED_FILE_BYTES) {
    return fail("This file is too large.");
  }
  let file: Partial<EncryptedMoveFile> | null;
  try {
    file = JSON.parse(text);
  } catch {
    return { kind: "other" };
  }
  if (file?.format !== FORMAT) return { kind: "other" };
  if (
    file.version !== VERSION ||
    file.kdf !== KDF ||
    file.cipher !== CIPHER
  ) {
    return fail("This file was made by a different version of VimTex.");
  }
  const { iterations } = file;
  if (
    Object.keys(file).sort().join() !== FIELDS ||
    typeof iterations !== "number" ||
    !Number.isInteger(iterations) ||
    iterations < ITERATIONS ||
    iterations > MAX_ITERATIONS ||
    fromBase64(file.salt)?.length !== SALT_BYTES ||
    fromBase64(file.iv)?.length !== IV_BYTES ||
    (fromBase64(file.data)?.length ?? 0) <= TAG_BYTES
  ) {
    return fail("This file is damaged or was changed.");
  }
  return { kind: "encrypted", file: file as EncryptedMoveFile };
}

/** Null when it does not open: AES-GCM cannot tell a wrong passphrase from a changed file. */
export async function decryptMoveFile(
  file: EncryptedMoveFile,
  passphrase: string,
): Promise<string | null> {
  const key = await deriveKey(
    passphrase,
    fromBase64(file.salt)!,
    file.iterations,
  );
  try {
    const text = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: fromBase64(file.iv)!,
        additionalData: headerBytes(file),
      },
      key,
      fromBase64(file.data)!,
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(text);
  } catch {
    return null;
  }
}

/** 100 random bits in groups, without letters that are easy to mix up. */
export function suggestPassphrase(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz023456789";
  const picks = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(picks, (n) => letters[n % letters.length])
    .join("")
    .replace(/(.{5})(?=.)/g, "$1-");
}
