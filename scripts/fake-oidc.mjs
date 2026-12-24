// A small OpenID provider for tests. It signs in whoever `provider.user` says, without asking.
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export const CLIENT = { clientId: "vimtex-test", clientSecret: "test-secret" };

export async function startFakeOidc(port = 0) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const codes = new Map();
  const provider = {
    issuer: "",
    user: { sub: "u-1", name: "Ada Lund" },
    /** Changes the claims before they are signed. */
    tamper: (claims) => claims,
    /** Signs with another key when set. */
    signingKey: null,
    /** Everything the token endpoint was asked. */
    requests: 0,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };

  async function token(req, res) {
    provider.requests += 1;
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    const flow = codes.get(form.get("code"));
    codes.delete(form.get("code"));
    const basic = `Basic ${Buffer.from(`${CLIENT.clientId}:${CLIENT.clientSecret}`).toString("base64")}`;
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    const good =
      flow &&
      req.headers.authorization === basic &&
      challenge === flow.code_challenge &&
      form.get("redirect_uri") === flow.redirect_uri;
    if (!good) return send(res, 400, { error: "invalid_grant" });
    const now = Math.floor(Date.now() / 1000);
    const claims = provider.tamper({
      iss: provider.issuer,
      aud: CLIENT.clientId,
      iat: now,
      exp: now + 300,
      nonce: flow.nonce,
      ...flow.user,
    });
    const id_token = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .sign(provider.signingKey ?? privateKey);
    send(res, 200, { access_token: "unused", token_type: "Bearer", id_token });
  }

  function send(res, status, body) {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, provider.issuer);
    if (url.pathname === "/.well-known/openid-configuration") {
      return send(res, 200, {
        issuer: provider.issuer,
        authorization_endpoint: `${provider.issuer}/authorize`,
        token_endpoint: `${provider.issuer}/token`,
        jwks_uri: `${provider.issuer}/keys`,
      });
    }
    if (url.pathname === "/keys") {
      return send(res, 200, { keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] });
    }
    if (url.pathname === "/token") return token(req, res);
    if (url.pathname === "/authorize") {
      const flow = Object.fromEntries(url.searchParams);
      const code = randomBytes(12).toString("hex");
      codes.set(code, { ...flow, user: provider.user });
      const back = new URL(flow.redirect_uri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", flow.state);
      return res.writeHead(302, { location: back.href }).end();
    }
    send(res, 404, {});
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  provider.issuer = `http://127.0.0.1:${server.address().port}`;
  return provider;
}
