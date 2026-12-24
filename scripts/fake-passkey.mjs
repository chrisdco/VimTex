// Stands in for a fingerprint reader or security key in tests.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

/** A software security key: makes and uses one passkey, the way a browser would report it. */
export function device({ origin = "https://app.test", verified = true } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const id = randomBytes(16);
  const jwk = publicKey.export({ format: "jwk" });
  const cborBytes = (b) => {
    const size = b.length < 24 ? [0x40 + b.length] : b.length < 256 ? [0x58, b.length] : [0x59, b.length >> 8, b.length & 255];
    return Buffer.concat([Buffer.from(size), b]);
  };
  const cborText = (s) => Buffer.concat([Buffer.from([0x60 + s.length]), Buffer.from(s)]);
  const flags = verified ? 0x05 : 0x01;
  const rpHash = createHash("sha256").update(new URL(origin).hostname).digest();
  const client = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const answer = (response) => ({
    id: id.toString("base64url"),
    rawId: id.toString("base64url"),
    type: "public-key",
    clientExtensionResults: {},
    response,
  });
  return {
    register({ challenge }) {
      const cose = Buffer.concat([
        Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
        cborBytes(Buffer.from(jwk.x, "base64url")),
        Buffer.from([0x22]),
        cborBytes(Buffer.from(jwk.y, "base64url")),
      ]);
      const authData = Buffer.concat([rpHash, Buffer.from([0x40 | flags, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
      const attestation = Buffer.concat([
        Buffer.from([0xa3]),
        cborText("fmt"), cborText("none"),
        cborText("attStmt"), Buffer.from([0xa0]),
        cborText("authData"), cborBytes(authData),
      ]);
      return answer({
        clientDataJSON: client("webauthn.create", challenge).toString("base64url"),
        attestationObject: attestation.toString("base64url"),
      });
    },
    use({ challenge }) {
      const authData = Buffer.concat([rpHash, Buffer.from([flags, 0, 0, 0, 0])]);
      const data = client("webauthn.get", challenge);
      const signed = Buffer.concat([authData, createHash("sha256").update(data).digest()]);
      return answer({
        clientDataJSON: data.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: sign("sha256", signed, privateKey).toString("base64url"),
      });
    },
  };
}
