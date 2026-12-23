import assert from "node:assert/strict";
import test from "node:test";
import {
  canEncrypt,
  decryptMoveFile,
  encryptMoveFile,
  MAX_ENCRYPTED_FILE_BYTES,
  parseEncryptedMoveFile,
  suggestPassphrase,
} from "./move-file-crypto.ts";

const PASS = "correct horse caf\u00e9";
const SECRET = '{"edit":"the-edit-key","title":"π"}';
const sealed = await encryptMoveFile(SECRET, PASS);
const change = (patch) =>
  parseEncryptedMoveFile(JSON.stringify({ ...JSON.parse(sealed), ...patch }));
/** Change one bit of a base64 field, keeping it valid base64. */
const flip = (field) => {
  const bytes = Buffer.from(JSON.parse(sealed)[field], "base64");
  bytes[0] ^= 1;
  return { [field]: bytes.toString("base64") };
};

test("opens with the passphrase and hides what it holds", async () => {
  assert.ok(!sealed.includes("edit-key"));
  const { kind, file } = parseEncryptedMoveFile(sealed);
  assert.equal(kind, "encrypted");
  assert.equal(file.iterations, 600_000);
  assert.equal(await decryptMoveFile(file, PASS), SECRET);
  // The same words typed with a separate accent character.
  assert.equal(await decryptMoveFile(file, PASS.normalize("NFD")), SECRET);
});

test("a wrong passphrase does not open it", async () => {
  const { file } = parseEncryptedMoveFile(sealed);
  assert.equal(await decryptMoveFile(file, `${PASS} `), null);
});

test("a change anywhere, header included, does not open it", async () => {
  for (const patch of [
    flip("salt"),
    flip("iv"),
    flip("data"),
    { iterations: 600_001 },
  ]) {
    const { kind, file } = change(patch);
    assert.equal(kind, "encrypted");
    assert.equal(await decryptMoveFile(file, PASS), null, Object.keys(patch)[0]);
  }
  // The header is authenticated by itself, not only through the key.
  const { file } = parseEncryptedMoveFile(sealed);
  assert.equal(await decryptMoveFile({ ...file, version: 2 }, PASS), null);
});

test("every file has its own salt and IV", async () => {
  const [a, b] = [JSON.parse(sealed), JSON.parse(await encryptMoveFile(SECRET, PASS))];
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
});

test("bad headers are refused before any slow work", () => {
  for (const patch of [
    { version: 2 },
    { kdf: "PBKDF2-SHA-1" },
    { cipher: "none" },
    { iterations: 1 },
    { iterations: 2_000_001 },
    { iterations: 600_000.5 },
    { iterations: "600000" },
    { salt: "AAAA" },
    { iv: "" },
    { data: "AAAA" },
    { data: "not base64!" },
    { data: 5 },
    { extra: 1 },
  ]) {
    assert.equal(change(patch).kind, "error", JSON.stringify(patch));
  }
  assert.equal(
    parseEncryptedMoveFile(" ".repeat(MAX_ENCRYPTED_FILE_BYTES + 1)).kind,
    "error",
  );
});

test("other files are left to the plain reader", () => {
  for (const text of ["{", "null", "[]", '{"format":"vimtex-rooms"}']) {
    assert.equal(parseEncryptedMoveFile(text).kind, "other");
  }
});

test("suggested passphrases are long and different", () => {
  assert.match(suggestPassphrase(), /^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/);
  assert.notEqual(suggestPassphrase(), suggestPassphrase());
  assert.equal(canEncrypt(), true);
});
