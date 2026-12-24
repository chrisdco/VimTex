/**
 * Production/dev server: Next.js + Yjs WebSocket on the same port.
 * Room URL shape: ws(s)://host/<roomId>
 *
 * In-memory Yjs rooms with no clients are destroyed after YROOM_IDLE_MS
 * (default 30 minutes; see scripts/y-ws/utils.js). YPERSISTENCE keeps disk
 * copies; without it, a server restart also clears all rooms.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { parse } from "node:url";
import next from "next";
import { WebSocketServer } from "ws";
import { startAutoTunnel } from "./scripts/auto-tunnel.mjs";

const require = createRequire(import.meta.url);
const dev = process.env.NODE_ENV !== "production";

// Next reads .env later than this. The rooms read their settings as they load,
// so without it YPERSISTENCE in .env was ignored and a restart lost the notes.
const { loadEnvConfig } = createRequire(require.resolve("next/package.json"))("@next/env");
loadEnvConfig(process.cwd(), dev);
const { setupWSConnection, MAX_WS_MESSAGE_BYTES } = require("./scripts/y-ws/utils.js");

const hostname = process.env.HOST || "0.0.0.0";
const port = Number.parseInt(process.env.PORT || "3001", 10);

const app = next({ dev, hostname, port });
await app.prepare();

const handle = app.getRequestHandler();
const upgradeHandler = app.getUpgradeHandler();

const server = createServer((req, res) => {
  const parsedUrl = parse(req.url || "/", true);
  handle(req, res, parsedUrl);
});

const wss = new WebSocketServer({
  noServer: true,
  // `ws` allows 100 MB by default, and one message goes to everyone in the room.
  maxPayload: MAX_WS_MESSAGE_BYTES,
});

wss.on("connection", (conn, req) => {
  setupWSConnection(conn, req);
});

server.on("upgrade", (req, socket, head) => {
  const { pathname } = parse(req.url || "/", true);

  if (pathname === "/_next/webpack-hmr" || pathname?.startsWith("/_next/")) {
    void upgradeHandler(req, socket, head);
    return;
  }

  if (
    pathname &&
    pathname !== "/" &&
    !pathname.startsWith("/api") &&
    !pathname.includes(".")
  ) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
    return;
  }

  socket.destroy();
});

server.listen(port, hostname, () => {
  console.log(`VimTex ready on http://${hostname}:${port}`);
  console.log(`Yjs WebSocket on ws://${hostname}:${port}/<room>`);
  startAutoTunnel(port);
});
