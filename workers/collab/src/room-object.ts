import { DurableObject } from "cloudflare:workers";
import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import { messageYjsSyncStep1 } from "y-protocols/sync";
import { createHash, randomBytes } from "node:crypto";
import {
  authorizeRoom,
  createAuthToken,
  createEditSecret,
  createViewToken,
  hashEditSecret,
  hashPassword,
  parseCredentials,
  requireRoomSecret,
  snapshotAuthor,
  verifyEditSecret,
  verifyPassword,
  type AuthResult,
  type RoomCredentials,
  type SnapshotAuthor,
} from "./auth";
import { PASS_TTL_MS, ROOMS_NEED_TEAM, TEAM_KEEPS_SETTINGS } from "../../../lib/team/contract";
import type { RoomAbout } from "../../../lib/team/server/types";
import {
  CLOSE_AUTH,
  CLOSE_EXPIRED,
  CLOSE_PASSWORD,
  CLOSE_POLICY,
  CLOSE_RATE,
  CLOSE_TOO_LARGE,
  MAX_MESSAGE_BYTES,
  MAX_SNAPSHOT_BYTES,
  MAX_YJS_STATE_BYTES,
  MESSAGE_RATE_MAX,
  MESSAGE_RATE_WINDOW_MS,
  PERSIST_DEBOUNCE_MS,
  PERSIST_MAX_WAIT_MS,
  PUBLIC_BETA_TTL_MS,
  TOO_MANY_NEW_ROOMS,
  WHOLE_NOTE_COST,
  logEvent,
  roomMakingAllowed,
  whereFailed,
} from "./constants";
import { configuredOrigins, json } from "./cors";
import { hasPlace } from "./places";
import {
  deleteAllSnapshots,
  deleteSnapshot,
  deleteYjsState,
  enforceSnapshotRetention,
  insertSnapshot,
  latestSnapshotMatches,
  listSnapshots,
  migrateSchema,
  passFloor,
  pinnedAreFull,
  raisePassFloor,
  EVERYONE,
  TOO_MANY_PINNED,
  querySnapshots,
  readMeta,
  readSnapshot,
  readYjsState,
  updateSnapshotMeta,
  upsertMeta,
  writeYjsState,
  type RoomMetaRow,
} from "./storage";
import { sketchesOf } from "../../../lib/sketch-carry";
import { diffLines, summarizeDiff } from "./text-diff";
import {
  applyStoredState,
  bytesToBase64,
  createRoomAwareness,
  createRoomDoc,
  decodeCodemirror,
  encodeAwarenessStates,
  encodeAwarenessUpdate,
  copyVersion,
  encodeVersion,
  encodeDoc,
  encodeDocUpdate,
  encodeSyncStep1,
  handleIncoming,
  MESSAGE_SYNC,
  nextAwarenessIds,
  restoreVersion,
  sketchFingerprint,
  type SocketAttachment,
  type SocketRole,
} from "./yjs-protocol";

const TTL_PRESETS_MS: Record<string, number | null> = {
  never: null,
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": PUBLIC_BETA_TTL_MS,
};

type RateBucket = { count: number; resetAt: number };

/** Rooms keep the shorter passwords they already have. */
const MIN_PASSWORD = 8;
const OWNER_ONLY =
  "Only the person who made this room can change its password or expiry, in the browser they made it in.";
const HISTORY_NEEDS_EDIT = "Earlier versions open with an edit link, not a view link.";
const MAX_KIND = 32;

/**
 * A view link shows the note as it is now, not what was taken out of it. Team
 * members who only read are known by name and do see earlier versions.
 */
function byViewLink(auth: AuthResult): boolean {
  return auth.ok && auth.role === "view" && !auth.member;
}

export class RoomObject extends DurableObject<Env> {
  private doc: Y.Doc | null = null;
  private awareness: awarenessProtocol.Awareness | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private firstDirtyAt = 0;
  private persistInFlight: Promise<void> | null = null;
  private readonly rates = new WeakMap<WebSocket, RateBucket>();
  private schemaReady = false;
  private erased = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      if (this.made()) this.ensureSchema();
    });
  }

  /** Tables are written rows the free plan counts, so asking about a made-up room must not add any. */
  private made(): boolean {
    return (
      this.schemaReady ||
      this.ctx.storage.sql
        .exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'room_meta'`)
        .toArray().length > 0
    );
  }

  private meta(): RoomMetaRow | null {
    return this.schemaReady ? readMeta(this.ctx.storage.sql) : null;
  }

  private ensureSchema(): void {
    if (this.schemaReady) return;
    migrateSchema(this.ctx.storage.sql);
    this.schemaReady = true;
  }

  private ttlNeverAllowed(): boolean {
    return this.env.TTL_NEVER_ALLOWED !== "false";
  }

  private defaultTtlMs(): number {
    const raw = Number(this.env.DEFAULT_TTL_MS || "0");
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }

  private roomIdFromRequest(request: Request): string {
    const url = new URL(request.url);
    const api = url.pathname.match(
      /^\/api\/rooms\/([a-zA-Z0-9_-]{4,64})(?:\/|$)/,
    );
    if (api?.[1]) return api[1];
    const ws = url.pathname.match(/^\/([a-zA-Z0-9_-]{4,64})$/);
    return ws?.[1] ?? "unknown";
  }

  private metaAuthShape(meta: RoomMetaRow | null): {
    expired: boolean;
    passwordHash: string | null;
    editSecretHash: string | null;
    editSecretLegacy: string | null;
    teamId?: string | null;
    linkPolicy?: RoomMetaRow["linkPolicy"];
    linkEpoch?: number;
    passFloor?: (memberId: string) => number;
  } {
    if (!meta) {
      return {
        expired: false,
        passwordHash: null,
        editSecretHash: null,
        editSecretLegacy: null,
      };
    }
    const expired =
      meta.expired ||
      (meta.expiresAt != null && meta.expiresAt <= Date.now());
    return {
      expired,
      passwordHash: meta.passwordHash,
      editSecretHash: meta.editSecretHash,
      editSecretLegacy: meta.editSecretLegacy,
      teamId: meta.teamId,
      linkPolicy: meta.linkPolicy,
      linkEpoch: meta.linkEpoch,
      passFloor: (memberId) => passFloor(this.ctx.storage.sql, memberId),
    };
  }

  private ensureDoc(): Y.Doc {
    if (this.doc) return this.doc;
    this.ensureSchema();
    const doc = createRoomDoc();
    applyStoredState(doc, readYjsState(this.ctx.storage.sql));
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      this.broadcast(encodeDocUpdate(update), origin instanceof WebSocket ? origin : null);
      this.schedulePersist();
    });
    this.doc = doc;
    return doc;
  }

  private ensureAwareness(): awarenessProtocol.Awareness {
    if (this.awareness) return this.awareness;
    const awareness = createRoomAwareness();
    awareness.on(
      "update",
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const changed = added.concat(updated, removed);
        const payload = encodeAwarenessUpdate(awareness, changed);
        // Echo to the sender too: y-websocket reconnects after 30s without any
        // incoming message, so someone editing alone relies on hearing their
        // own awareness renewals.
        this.broadcast(payload, null);
        for (const ws of this.ctx.getWebSockets()) {
          const att = (ws.deserializeAttachment() || {}) as SocketAttachment;
          const ids = att.awarenessIds ?? [];
          const next = nextAwarenessIds(
            ids,
            ws === origin,
            added.concat(updated),
            removed,
          );
          if (next !== ids) ws.serializeAttachment({ ...att, awarenessIds: next });
        }
      },
    );
    this.awareness = awareness;
    return awareness;
  }

  private schedulePersist(): void {
    const now = Date.now();
    if (!this.firstDirtyAt) this.firstDirtyAt = now;
    const wait = Math.min(
      PERSIST_DEBOUNCE_MS,
      Math.max(0, PERSIST_MAX_WAIT_MS - (now - this.firstDirtyAt)),
    );
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      void this.flush();
    }, wait);
  }

  private async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.persistInFlight) return this.persistInFlight;
    const doc = this.doc;
    if (!doc) return;
    let tooLarge = false;
    this.persistInFlight = this.ctx.blockConcurrencyWhile(async () => {
      const update = encodeDoc(doc);
      if (update.byteLength > MAX_YJS_STATE_BYTES) {
        logEvent("vimtex.room.persist", {
          ok: false,
          error: "too_large",
          bytes: update.byteLength,
        });
        tooLarge = true;
        return;
      }
      writeYjsState(this.ctx.storage.sql, update);
      this.firstDirtyAt = 0;
      logEvent("vimtex.room.persist", { ok: true, bytes: update.byteLength });
    });
    try {
      await this.persistInFlight;
    } finally {
      this.persistInFlight = null;
    }
    if (tooLarge) this.rejectOversizedDoc();
  }

  /**
   * Throwing inside blockConcurrencyWhile resets the object and loops. Instead
   * drop the unsaved growth and close sockets with a reason.
   */
  private rejectOversizedDoc(): void {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(CLOSE_TOO_LARGE, "Note too large to save");
      } catch {
        // ignore
      }
    }
    this.doc?.destroy();
    this.doc = null;
    this.awareness = null;
    this.firstDirtyAt = 0;
  }

  private broadcast(message: Uint8Array, except: WebSocket | null): void {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ws.send(message);
      } catch {
        try {
          ws.close(CLOSE_POLICY, "send failed");
        } catch {
          // ignore
        }
      }
    }
  }

  private authorize(
    roomId: string,
    creds: RoomCredentials,
    mode: "read" | "write" | "ws",
  ) {
    const secret = requireRoomSecret(this.env);
    return authorizeRoom(
      roomId,
      creds,
      this.metaAuthShape(this.meta()),
      secret,
      mode,
    );
  }

  async fetch(request: Request): Promise<Response> {
    try {
      requireRoomSecret(this.env);
    } catch {
      return json(this.env, request, { error: "ROOM_SECRET is not configured." }, 503);
    }
    const url = new URL(request.url);
    if (request.headers.get("Upgrade") === "websocket") {
      return this.handleUpgrade(request, url);
    }
    const response = await this.handleHttp(request, url);
    // Responding before the body is consumed (e.g. an early 403) throws an
    // uncaught stream error that resets the object for the next request.
    if (request.body && !request.bodyUsed) await request.arrayBuffer();
    return response;
  }

  async alarm(): Promise<void> {
    try {
      await this.flush();
    } catch (err) {
      logEvent("vimtex.room.alarm", { ok: false, reason: "flush", ...whereFailed(err) });
    }
    const meta = this.meta();
    if (!meta) return;
    if (meta.expiresAt && meta.expiresAt <= Date.now() && !meta.expired) {
      // Or typing that is still on its way would be saved again.
      this.erased = true;
      deleteYjsState(this.ctx.storage.sql);
      deleteAllSnapshots(this.ctx.storage.sql);
      upsertMeta(this.ctx.storage.sql, { expired: true });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(CLOSE_EXPIRED, "room expired");
        } catch {
          // ignore
        }
      }
      if (this.doc) {
        this.doc.destroy();
        this.doc = null;
        this.awareness = null;
      }
      logEvent("vimtex.room.expired", { ok: true });
      return;
    }
    if (meta.expiresAt && meta.expiresAt > Date.now()) {
      await this.ctx.storage.setAlarm(meta.expiresAt);
    }
  }

  async webSocketMessage(
    ws: WebSocket,
    message: ArrayBuffer | string,
  ): Promise<void> {
    const att = (ws.deserializeAttachment() || {}) as SocketAttachment;
    const role = att.role || "legacy";
    if (typeof message === "string") {
      ws.close(CLOSE_POLICY, "binary required");
      return;
    }
    // Closing needs the other side's answer. Until then nothing it sends may count.
    if (this.erased || att.revoked) return;
    const bytes = new Uint8Array(message);
    if (bytes.byteLength > MAX_MESSAGE_BYTES) {
      ws.close(CLOSE_TOO_LARGE, "message too large");
      return;
    }
    const now = Date.now();
    const bucket = this.rates.get(ws) ?? { count: 0, resetAt: now + MESSAGE_RATE_WINDOW_MS };
    if (now >= bucket.resetAt) {
      bucket.count = 0;
      bucket.resetAt = now + MESSAGE_RATE_WINDOW_MS;
    }
    const asksForNote = bytes[0] === MESSAGE_SYNC && bytes[1] === messageYjsSyncStep1;
    bucket.count += asksForNote ? WHOLE_NOTE_COST : 1;
    this.rates.set(ws, bucket);
    if (bucket.count > MESSAGE_RATE_MAX) {
      ws.close(CLOSE_RATE, "rate limit");
      return;
    }
    try {
      const reply = handleIncoming(
        () => this.ensureDoc(),
        this.ensureAwareness(),
        bytes,
        role,
        ws,
        att.awarenessIds?.length ?? 0,
      );
      if (reply) ws.send(reply);
    } catch (err) {
      logEvent("vimtex.ws.message", {
        ok: false,
        ...whereFailed(err),
      });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = (ws.deserializeAttachment() || {}) as SocketAttachment;
    if (this.awareness && att.awarenessIds?.length) {
      awarenessProtocol.removeAwarenessStates(
        this.awareness,
        att.awarenessIds,
        null,
      );
    }
    // When a whole class leaves at once, one write is enough. The last to go
    // writes even without edits: that is when the room was last used.
    const others = this.ctx.getWebSockets().some((s) => s !== ws && s.readyState === WebSocket.OPEN);
    if (others && !this.firstDirtyAt) return;
    try {
      await this.flush();
    } catch {
      // ignore
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(CLOSE_POLICY, "socket error");
    } catch {
      // ignore
    }
  }

  private handleUpgrade(request: Request, url: URL): Response {
    const roomId = this.roomIdFromRequest(request);
    const origin = request.headers.get("Origin");
    if (origin && !this.originOk(origin)) {
      return json(this.env, request, { error: "Origin not allowed." }, 403);
    }
    const creds = parseCredentials(request, url);
    const auth = this.authorize(roomId, creds, "ws");
    if (!auth.ok) {
      return json(this.env, request, { error: auth.error }, auth.status === 410 ? 410 : 401);
    }
    const sockets = this.ctx.getWebSockets();
    const role: SocketRole =
      auth.role === "view" ? "view" : auth.role === "edit" ? "edit" : "legacy";
    if (!hasPlace(role, sockets)) {
      return json(this.env, request, { error: "Room is full." }, 503);
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      role,
      awarenessIds: [],
      ...(auth.member ? { memberId: auth.member.id } : {}),
    } satisfies SocketAttachment);
    if (auth.member) this.renew();
    const doc = this.ensureDoc();
    server.send(encodeSyncStep1(doc));
    const awarenessMsg = this.awareness
      ? encodeAwarenessStates(this.awareness)
      : null;
    if (awarenessMsg) server.send(awarenessMsg);
    logEvent("vimtex.ws.open", { role, connections: sockets.length + 1 });
    return new Response(null, { status: 101, webSocket: client });
  }

  private originOk(origin: string): boolean {
    return configuredOrigins(this.env).includes(origin);
  }

  private async handleHttp(request: Request, url: URL): Promise<Response> {
    const roomId = this.roomIdFromRequest(request);
    const rest =
      url.pathname.replace(/^\/api\/rooms\/[^/]+\/?/, "") || "";
    const parts = rest.split("/").filter(Boolean);
    const creds = parseCredentials(request, url);

    if (request.method === "POST" && parts[0] === "internal" && parts[1] === "bootstrap") {
      return this.bootstrap(request, roomId);
    }
    if (request.method === "POST" && parts[0] === "internal" && parts[1] === "team") {
      return this.fromTeam(request, roomId);
    }
    if (request.method === "POST" && parts[0] === "internal" && parts[1] === "export" && parts[2]) {
      return this.exportSnapshot(request, roomId, parts[2], creds);
    }

    try {
      if (parts[0] === "meta" && request.method === "GET") {
        return this.getMeta(request, roomId);
      }
      if (parts[0] === "meta" && request.method === "PATCH") {
        return this.patchMeta(request, roomId, creds);
      }
      if (parts[0] === "unlock" && request.method === "POST") {
        return this.unlock(request, roomId);
      }
      if (parts[0] === "capabilities" && request.method === "GET") {
        return this.getCapabilities(request, roomId);
      }
      if (parts[0] === "capabilities" && request.method === "POST") {
        return this.postCapabilities(request, roomId, creds);
      }
      if (parts[0] === "view-token") {
        return json(
          this.env,
          request,
          {
            error:
              "View tokens are no longer minted from GET /view-token. Use POST /capabilities with includeViewToken.",
            roomId,
          },
          410,
        );
      }
      if (parts[0] === "snapshots" && parts.length === 1 && request.method === "GET") {
        return this.listSnaps(request, url, roomId, creds);
      }
      if (parts[0] === "snapshots" && parts.length === 1 && request.method === "POST") {
        return this.createSnap(request, roomId, creds);
      }
      if (parts[0] === "snapshots" && parts[1] && parts[2] === "diff" && request.method === "POST") {
        return this.diffSnap(request, url, roomId, parts[1], creds);
      }
      if (parts[0] === "snapshots" && parts[1] && parts[2] === "fork") {
        return json(this.env, request, { error: "Fork is handled by the Worker." }, 400);
      }
      if (parts[0] === "snapshots" && parts[1] && request.method === "GET") {
        return this.getSnap(request, roomId, parts[1], creds);
      }
      if (parts[0] === "snapshots" && parts[1] && request.method === "POST") {
        return await this.restoreSnap(request, url, roomId, parts[1], creds);
      }
      if (parts[0] === "snapshots" && parts[1] && request.method === "PATCH") {
        return this.patchSnap(request, roomId, parts[1], creds);
      }
      if (parts[0] === "snapshots" && parts[1] && request.method === "DELETE") {
        return this.deleteSnap(request, roomId, parts[1], creds);
      }
      return json(this.env, request, { error: "Not found." }, 404);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Room error";
      if (message === TOO_MANY_PINNED) {
        return json(this.env, request, { error: message }, 507);
      }
      if (message.includes("too large") || message.includes("Export and shorten")) {
        return json(this.env, request, { error: message }, 413);
      }
      logEvent("vimtex.http.error", { method: request.method, path: parts.join("/"), ...whereFailed(err) });
      return json(this.env, request, { error: "Internal room error." }, 500);
    }
  }

  private getMeta(request: Request, roomId: string): Response {
    const meta = this.meta();
    const expired =
      Boolean(meta?.expired) ||
      (meta?.expiresAt != null && meta.expiresAt <= Date.now());
    return json(this.env, request, {
      roomId,
      requiresPassword: Boolean(meta?.passwordHash),
      hasEditAcl: Boolean(meta?.editSecretHash || meta?.editSecretLegacy),
      expiresAt: meta?.expiresAt ?? null,
      expired,
      createdAt: meta?.createdAt ?? null,
      hasOwner: Boolean(meta?.ownerHash),
      ttlNeverAllowed: this.ttlNeverAllowed(),
      teamId: meta?.teamId ?? null,
    });
  }

  private async patchMeta(
    request: Request,
    roomId: string,
    creds: RoomCredentials,
  ): Promise<Response> {
    const auth = this.authorize(roomId, creds, "write");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    if (this.meta()?.teamId) {
      return json(this.env, request, { error: TEAM_KEEPS_SETTINGS }, 403);
    }
    const ownerHash = this.meta()?.ownerHash;
    if (ownerHash && !verifyEditSecret(creds.owner, ownerHash)) {
      return json(this.env, request, { error: OWNER_ONLY }, 403);
    }
    let body: {
      password?: string | null;
      clearPassword?: boolean;
      ttl?: string | null;
      expiresAt?: number | null;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json(this.env, request, { error: "Invalid JSON body." }, 400);
    }
    const patch: Partial<RoomMetaRow> = {};
    if (body.clearPassword) {
      patch.passwordHash = null;
    } else if (typeof body.password === "string") {
      const trimmed = body.password.trim();
      if (trimmed.length < MIN_PASSWORD || trimmed.length > 128) {
        return json(this.env, request, { error: `Password must be ${MIN_PASSWORD}–128 characters.` }, 400);
      }
      patch.passwordHash = hashPassword(trimmed);
    }
    if (body.ttl != null && body.ttl !== "") {
      if (!(body.ttl in TTL_PRESETS_MS)) {
        return json(this.env, request, { error: "Unknown ttl preset." }, 400);
      }
      if (body.ttl === "never" && !this.ttlNeverAllowed()) {
        return json(
          this.env,
          request,
          { error: "This deployment does not allow rooms without expiry." },
          400,
        );
      }
      const ms = TTL_PRESETS_MS[body.ttl]!;
      patch.expiresAt = ms == null ? null : Date.now() + ms;
    } else if (body.expiresAt !== undefined) {
      const at = body.expiresAt;
      if (at !== null && (typeof at !== "number" || !Number.isFinite(at) || at <= Date.now())) {
        return json(this.env, request, { error: "expiresAt must be a future time." }, 400);
      }
      if (!this.ttlNeverAllowed() && (at === null || at > Date.now() + PUBLIC_BETA_TTL_MS)) {
        return json(
          this.env,
          request,
          { error: "Rooms on this deployment expire within 30 days." },
          400,
        );
      }
      patch.expiresAt = at;
    }
    if (Object.keys(patch).length === 0) {
      return json(this.env, request, { error: "No password or ttl changes provided." }, 400);
    }
    // Someone chose an expiry, so it no longer moves by itself.
    if (patch.expiresAt !== undefined) patch.autoRenew = false;
    const meta = upsertMeta(this.ctx.storage.sql, patch);
    if (meta.expiresAt) await this.ctx.storage.setAlarm(meta.expiresAt);
    const authToken = patch.passwordHash
      ? createAuthToken(roomId, requireRoomSecret(this.env), patch.passwordHash)
      : undefined;
    if (authToken) this.closeWhere((s) => !s.memberId, "password changed", CLOSE_PASSWORD);
    return json(this.env, request, {
      roomId,
      requiresPassword: Boolean(meta.passwordHash),
      hasOwner: Boolean(meta.ownerHash),
      expiresAt: meta.expiresAt,
      expired: meta.expired,
      authToken,
      ttlNeverAllowed: this.ttlNeverAllowed(),
    });
  }

  private async unlock(request: Request, roomId: string): Promise<Response> {
    const meta = this.meta();
    const shape = this.metaAuthShape(meta);
    if (shape.expired) {
      return json(this.env, request, { error: "This room has expired." }, 410);
    }
    if (!meta?.passwordHash) {
      return json(this.env, request, { authToken: null, requiresPassword: false });
    }
    let body: { password?: string };
    try {
      body = (await request.json()) as { password?: string };
    } catch {
      return json(this.env, request, { error: "Invalid JSON body." }, 400);
    }
    if (!verifyPassword(body.password ?? "", meta.passwordHash)) {
      return json(this.env, request, { error: "Incorrect password." }, 401);
    }
    return json(this.env, request, {
      authToken: createAuthToken(roomId, requireRoomSecret(this.env), meta.passwordHash),
      requiresPassword: true,
    });
  }

  private getCapabilities(request: Request, roomId: string): Response {
    const meta = this.meta();
    const shape = this.metaAuthShape(meta);
    return json(this.env, request, {
      roomId,
      hasEditAcl: Boolean(shape.editSecretHash || shape.editSecretLegacy),
      requiresPassword: Boolean(shape.passwordHash),
      expired: shape.expired,
    });
  }

  private async postCapabilities(
    request: Request,
    roomId: string,
    creds: RoomCredentials,
  ): Promise<Response> {
    let body: { edit?: string | null; includeViewToken?: boolean } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      // empty ok
    }
    const mayMake = this.meta() !== null || (await roomMakingAllowed(this.env, request));
    // Read after the waits: someone else may have made the room meanwhile.
    const meta = this.meta();
    const shape = this.metaAuthShape(meta);
    if (shape.expired) {
      return json(this.env, request, { error: "This room has expired." }, 410);
    }
    const presented =
      typeof body.edit === "string" && body.edit.trim()
        ? body.edit.trim()
        : creds.edit;
    let stored = shape.editSecretHash || shape.editSecretLegacy;
    let editForClient = presented ?? "";
    let upgraded = false;
    let owner: string | undefined;
    if (!stored) {
      if (this.env.ROOM_CREATE === "team") {
        return json(this.env, request, { error: ROOMS_NEED_TEAM, needsTeam: true }, 403);
      }
      if (!mayMake) return json(this.env, request, { error: TOO_MANY_NEW_ROOMS }, 429);
      this.ensureSchema();
      const edit = createEditSecret();
      owner = createEditSecret();
      const defaultTtl = this.defaultTtlMs();
      upsertMeta(this.ctx.storage.sql, {
        editSecretHash: hashEditSecret(edit),
        editSecretLegacy: null,
        ownerHash: hashEditSecret(owner),
        expiresAt:
          meta?.expiresAt ?? (defaultTtl > 0 ? Date.now() + defaultTtl : null),
      });
      const next = this.meta();
      if (next?.expiresAt) await this.ctx.storage.setAlarm(next.expiresAt);
      editForClient = edit;
      upgraded = true;
    } else {
      const linksEdit = !shape.teamId || shape.linkPolicy === "edit";
      if (!linksEdit || !verifyEditSecret(presented, stored)) {
        return json(
          this.env,
          request,
          {
            error:
              "Edit capability required. Open an edit link or share from a tab that already has edit access.",
            hasEditAcl: true,
          },
          403,
        );
      }
      editForClient = presented!;
    }
    const payload: Record<string, unknown> = {
      roomId,
      edit: editForClient,
      hasEditAcl: true,
      upgraded,
      owner,
    };
    if (body.includeViewToken) {
      payload.viewToken = createViewToken(
        roomId,
        requireRoomSecret(this.env),
        shape.linkEpoch,
      );
    }
    return json(this.env, request, payload);
  }

  private listSnaps(
    request: Request,
    url: URL,
    roomId: string,
    creds: RoomCredentials,
  ): Response {
    const auth = this.authorize(roomId, creds, "read");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    if (byViewLink(auth)) {
      // Not refused: readers ask here whether their link works and there is room.
      return json(this.env, request, {
        snapshots: [],
        needsEdit: true,
        readersFull: !hasPlace("view", this.ctx.getWebSockets()),
      });
    }
    const q = url.searchParams.get("q") ?? "";
    const limitRaw = url.searchParams.get("limit");
    const offsetRaw = url.searchParams.get("offset");
    const wantsPage =
      limitRaw != null || offsetRaw != null || q.trim().length > 0;
    if (!wantsPage) {
      return json(this.env, request, {
        snapshots: listSnapshots(this.ctx.storage.sql).map((s) =>
          this.snapshotJson(roomId, s),
        ),
        // A browser cannot see why a socket was refused; embeds ask here.
        readersFull: !hasPlace("view", this.ctx.getWebSockets()),
      });
    }
    const page = querySnapshots(this.ctx.storage.sql, {
      q,
      limit: limitRaw != null ? Number(limitRaw) : 50,
      offset: offsetRaw != null ? Number(offsetRaw) : 0,
    });
    return json(this.env, request, {
      ...page,
      snapshots: page.snapshots.map((s) => this.snapshotJson(roomId, s)),
    });
  }

  private async createSnap(
    request: Request,
    roomId: string,
    creds: RoomCredentials,
  ): Promise<Response> {
    const auth = this.authorize(roomId, creds, "write");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    let label = "";
    let text: string | undefined;
    let kind: string | undefined;
    let createdBy: { name?: string; clientId?: number } | undefined;
    try {
      const body = (await request.json()) as {
        label?: string;
        text?: string;
        kind?: string;
        createdBy?: { name?: string; clientId?: number };
      };
      if (typeof body.label === "string") label = body.label;
      if (typeof body.text === "string") text = body.text;
      if (typeof body.kind === "string") kind = body.kind;
      if (body.createdBy && typeof body.createdBy === "object") {
        createdBy = body.createdBy;
      }
    } catch {
      // empty ok
    }
    const doc = this.ensureDoc();
    const update =
      typeof text === "string" ? encodeVersion(text, doc) : encodeDoc(doc);
    if (update.byteLength > MAX_SNAPSHOT_BYTES) {
      return json(
        this.env,
        request,
        { error: "Checkpoint is too large. Export and shorten the note." },
        413,
      );
    }
    try {
      const snap = this.writeSnapshot(roomId, update, label, {
        kind,
        createdBy: snapshotAuthor(auth, createdBy),
      });
      return json(this.env, request, { snapshot: snap }, 201);
    } catch (err) {
      return json(
        this.env,
        request,
        { error: err instanceof Error ? err.message : "Could not save checkpoint." },
        507,
      );
    }
  }

  private getSnap(
    request: Request,
    roomId: string,
    snapId: string,
    creds: RoomCredentials,
  ): Response {
    const auth = this.authorize(roomId, creds, "read");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    if (byViewLink(auth)) return json(this.env, request, { error: HISTORY_NEEDS_EDIT }, 403);
    const snap = readSnapshot(this.ctx.storage.sql, snapId);
    if (!snap) return json(this.env, request, { error: "Snapshot not found." }, 404);
    const text = decodeCodemirror(new Uint8Array(snap.update));
    return json(this.env, request, {
      meta: this.snapshotJson(roomId, snap),
      text,
      length: text.length,
    });
  }

  private async restoreSnap(
    request: Request,
    url: URL,
    roomId: string,
    snapId: string,
    creds: RoomCredentials,
  ): Promise<Response> {
    const auth = this.authorize(roomId, creds, "write");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    const action = url.searchParams.get("action") || "restore";
    if (action === "delete") {
      if (!readSnapshot(this.ctx.storage.sql, snapId)) {
        return json(this.env, request, { error: "Snapshot not found." }, 404);
      }
      deleteSnapshot(this.ctx.storage.sql, snapId);
      return json(this.env, request, {
        ok: true,
        snapshots: listSnapshots(this.ctx.storage.sql).map((s) =>
          this.snapshotJson(roomId, s),
        ),
      });
    }
    let checkpointCurrent = false;
    let currentText: string | undefined;
    try {
      const body = (await request.json()) as {
        checkpointCurrent?: boolean;
        currentText?: string;
      };
      checkpointCurrent = Boolean(body.checkpointCurrent);
      if (typeof body.currentText === "string") currentText = body.currentText;
    } catch {
      // empty ok
    }
    const snap = readSnapshot(this.ctx.storage.sql, snapId);
    if (!snap) return json(this.env, request, { error: "Snapshot not found." }, 404);
    const doc = this.ensureDoc();
    if (checkpointCurrent) {
      const pre = typeof currentText === "string" ? currentText : doc.getText("codemirror").toString();
      this.writeSnapshot(roomId, encodeVersion(pre, doc), "Pre-restore checkpoint", {
        kind: "pre_restore",
        skipDedupe: true,
        createdBy: snapshotAuthor(auth),
      });
    }
    const restoredText = restoreVersion(doc, new Uint8Array(snap.update));
    await this.flush();
    logEvent("vimtex.snapshot", {
      action: "restore",
      snapId,
      charLength: restoredText.length,
      byteLength: snap.byteLength,
    });
    return json(this.env, request, {
      ok: true,
      text: restoredText,
      length: restoredText.length,
      applied: true,
    });
  }

  private async patchSnap(
    request: Request,
    roomId: string,
    snapId: string,
    creds: RoomCredentials,
  ): Promise<Response> {
    const auth = this.authorize(roomId, creds, "write");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    let label: string | undefined;
    let pinned: boolean | undefined;
    try {
      const body = (await request.json()) as { label?: unknown; pinned?: unknown };
      if (typeof body.label === "string") label = body.label;
      if (typeof body.pinned === "boolean") pinned = body.pinned;
    } catch {
      return json(this.env, request, { error: "Invalid JSON body." }, 400);
    }
    if (label === undefined && pinned === undefined) {
      return json(this.env, request, { error: "Provide label and/or pinned." }, 400);
    }
    const meta = updateSnapshotMeta(this.ctx.storage.sql, snapId, { label, pinned });
    if (!meta) return json(this.env, request, { error: "Snapshot not found." }, 404);
    return json(this.env, request, { snapshot: this.snapshotJson(roomId, meta) });
  }

  private deleteSnap(
    request: Request,
    roomId: string,
    snapId: string,
    creds: RoomCredentials,
  ): Response {
    const auth = this.authorize(roomId, creds, "write");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    if (!readSnapshot(this.ctx.storage.sql, snapId)) {
      return json(this.env, request, { error: "Snapshot not found." }, 404);
    }
    deleteSnapshot(this.ctx.storage.sql, snapId);
    return json(this.env, request, { ok: true });
  }

  private async diffSnap(
    request: Request,
    url: URL,
    roomId: string,
    snapId: string,
    creds: RoomCredentials,
  ): Promise<Response> {
    const auth = this.authorize(roomId, creds, "read");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    if (byViewLink(auth)) return json(this.env, request, { error: HISTORY_NEEDS_EDIT }, 403);
    const snap = readSnapshot(this.ctx.storage.sql, snapId);
    if (!snap) return json(this.env, request, { error: "Snapshot not found." }, 404);
    const snapText = decodeCodemirror(new Uint8Array(snap.update));
    const against = url.searchParams.get("against") || "live";
    let compareText = "";
    if (against === "live") {
      let body: { liveText?: string };
      try {
        body = (await request.json()) as { liveText?: string };
      } catch {
        return json(this.env, request, { error: "liveText required." }, 400);
      }
      if (typeof body.liveText !== "string") {
        return json(this.env, request, { error: "liveText required." }, 400);
      }
      compareText = body.liveText;
    } else {
      const other = readSnapshot(this.ctx.storage.sql, against);
      if (!other) {
        return json(this.env, request, { error: "Comparison snapshot not found." }, 404);
      }
      compareText = decodeCodemirror(new Uint8Array(other.update));
    }
    const before = against === "live" ? snapText : compareText;
    const after = against === "live" ? compareText : snapText;
    const lines = diffLines(before, after);
    const summary = summarizeDiff(lines);
    const truncated = lines.length > 500;
    return json(this.env, request, {
      summary: { ...summary, truncated },
      lines: truncated ? undefined : lines,
    });
  }

  private exportSnapshot(
    request: Request,
    roomId: string,
    snapId: string,
    creds: RoomCredentials,
  ): Response {
    const auth = this.authorize(roomId, creds, "write");
    if (!auth.ok) return json(this.env, request, { error: auth.error }, auth.status);
    const snap = readSnapshot(this.ctx.storage.sql, snapId);
    if (!snap) return json(this.env, request, { error: "Snapshot not found." }, 404);
    const text = decodeCodemirror(new Uint8Array(snap.update));
    return json(this.env, request, {
      text,
      updateBase64: bytesToBase64(copyVersion(new Uint8Array(snap.update))),
      length: text.length,
      meta: this.snapshotJson(roomId, snap),
    });
  }

  /** A used team room does not run out; an unused one still does. */
  private renew(): void {
    const meta = this.meta();
    if (!meta?.autoRenew || meta.expiresAt == null) return;
    const next = Date.now() + (this.defaultTtlMs() || PUBLIC_BETA_TTL_MS);
    // Once a day is enough, and saves a write on every join.
    if (next - meta.expiresAt < 24 * 60 * 60 * 1000) return;
    upsertMeta(this.ctx.storage.sql, { expiresAt: next });
    void this.ctx.storage.setAlarm(next);
  }

  private closeWhere(
    match: (socket: SocketAttachment) => boolean,
    reason: string,
    code = CLOSE_AUTH,
  ): void {
    for (const ws of this.ctx.getWebSockets()) {
      const socket = (ws.deserializeAttachment() || {}) as SocketAttachment;
      if (!match(socket)) continue;
      ws.serializeAttachment({ ...socket, revoked: true });
      try {
        ws.close(code, reason);
      } catch {
        // already closing
      }
    }
  }

  /** Orders from the team this room belongs to; see RoomGateway in lib/team. */
  private async fromTeam(request: Request, roomId: string): Promise<Response> {
    const internal = this.env.AI_ADMISSION_SECRET?.trim() || requireRoomSecret(this.env);
    if (request.headers.get("x-vimtex-internal")?.trim() !== internal) {
      return json(this.env, request, { error: "Unauthorized." }, 401);
    }
    const body = (await request.json()) as {
      op:
        | "create" | "attach" | "policy" | "links" | "detach" | "drop"
        | "text" | "about" | "shut" | "reopen" | "erase";
      teamId: string;
      edit?: string;
      owner?: string;
      text?: string;
      linkPolicy?: RoomMetaRow["linkPolicy"];
      memberId?: string;
      at?: number;
      until?: number;
    };
    const sql = this.ctx.storage.sql;
    const secret = requireRoomSecret(this.env);
    const meta = this.meta();
    const reply = (value: object, status = 200) => json(this.env, request, value, status);
    if (body.op === "create") {
      if (meta) return reply({ error: "That room exists already." }, 409);
      this.ensureSchema();
      // Nobody has this secret; "New links" makes one people can use.
      upsertMeta(sql, { editSecretHash: hashEditSecret(createEditSecret()) });
      await this.joinTeam(body.teamId, body.linkPolicy ?? "off");
      this.ensureDoc().getText("codemirror").insert(0, body.text ?? "");
      await this.flush();
      return reply({ ok: true });
    }
    if (body.op === "erase") {
      // First, because an expired room can still hold more than its text.
      if (meta?.teamId === body.teamId) await this.erase();
      return reply({ ok: true });
    }
    if (!meta || this.metaAuthShape(meta).expired) {
      return reply({ error: "This room has expired or was never opened." }, 410);
    }
    if (body.op === "attach") {
      // The same team again finishes a move that stopped half way.
      if (meta.teamId && meta.teamId !== body.teamId) {
        return reply({ error: "This room already belongs to a team." }, 409);
      }
      if (!verifyEditSecret(body.edit, meta.editSecretHash || meta.editSecretLegacy)) {
        return reply({ error: "You need edit access to the room to add it to a team." }, 403);
      }
      // Moving it ends everyone's links, so a link alone is not enough.
      if (!meta.teamId && meta.ownerHash && !verifyEditSecret(body.owner, meta.ownerHash)) {
        return reply(
          { error: "Only the person who made this room can move it, in the browser they made it in." },
          403,
        );
      }
      await this.joinTeam(body.teamId, body.linkPolicy ?? "off");
      this.closeLinksOver(body.linkPolicy ?? "off");
      return reply({ ok: true });
    }
    if (meta.teamId !== body.teamId) {
      return reply({ error: "This room does not belong to that team." }, 409);
    }
    if (body.op === "policy") {
      upsertMeta(sql, { linkPolicy: body.linkPolicy ?? "off" });
      this.closeLinksOver(body.linkPolicy ?? "off");
      return reply({ ok: true });
    }
    if (body.op === "drop") {
      const memberId = body.memberId ?? "";
      raisePassFloor(sql, memberId, body.at ?? Date.now(), PASS_TTL_MS);
      this.closeWhere((s) => s.memberId === memberId, "team access changed");
      return reply({ ok: true });
    }
    if (body.op === "text") {
      const doc = this.ensureDoc();
      const text = doc.getText("codemirror").toString();
      return reply({ ok: true, text, sketches: sketchesOf(doc, text) });
    }
    if (body.op === "about") {
      // The size is read from storage, so store what was typed a moment ago first.
      if (this.persistTimer) await this.flush();
      return reply({ ok: true, ...this.about(meta) });
    }
    if (body.op === "shut") {
      upsertMeta(sql, {
        linkPolicy: "off",
        // The team decides when a room in its trash goes, so its own clock must not be first.
        ...(meta.expiresAt ? { expiresAt: Math.max(meta.expiresAt, body.until ?? 0) } : {}),
      });
      raisePassFloor(sql, EVERYONE, body.at ?? Date.now(), PASS_TTL_MS);
      this.closeWhere(() => true, "room moved to trash");
      return reply({ ok: true });
    }
    if (body.op === "reopen") {
      upsertMeta(sql, { linkPolicy: body.linkPolicy ?? "off" });
      this.renew();
      return reply({ ok: true });
    }
    // Both of these end every link that exists now.
    const edit = (body.op === "detach" && body.edit) || createEditSecret();
    const linkEpoch = meta.linkEpoch + 1;
    upsertMeta(sql, {
      editSecretHash: hashEditSecret(edit),
      editSecretLegacy: null,
      linkEpoch,
      ...(body.op === "detach" ? { teamId: null, linkPolicy: "edit", autoRenew: false } : {}),
    });
    this.closeWhere((s) => body.op === "detach" || !s.memberId, "links replaced");
    return reply({ ok: true, edit, view: createViewToken(roomId, secret, linkEpoch) });
  }

  private async joinTeam(teamId: string, linkPolicy: RoomMetaRow["linkPolicy"]): Promise<void> {
    const ttl = this.defaultTtlMs();
    const expiresAt = ttl > 0 ? Date.now() + ttl : null;
    upsertMeta(this.ctx.storage.sql, { teamId, linkPolicy, expiresAt, autoRenew: true, ownerHash: null });
    if (expiresAt) await this.ctx.storage.setAlarm(expiresAt);
  }

  private about(meta: RoomMetaRow): RoomAbout {
    const sql = this.ctx.storage.sql;
    const note = sql.exec(`SELECT updated_at, byte_length FROM yjs_state WHERE id = 1`).toArray()[0];
    const versions = listSnapshots(sql);
    return {
      usedAt:
        this.ctx.getWebSockets().length > 0 ? Date.now() : note ? Number(note.updated_at) : null,
      changedAt: note ? Number(note.updated_at) : null,
      bytes: versions.reduce((sum, v) => sum + v.byteLength, Number(note?.byte_length ?? 0)),
      expiresAt: meta.expiresAt,
      versions: versions.map((v) => ({
        id: v.id,
        label: v.label,
        createdAt: v.createdAt,
        kind: v.kind,
        pinned: v.pinned,
        characters: v.charLength,
        by: v.createdByName,
      })),
    };
  }

  /** Empties the whole database, then marks the id as used up so nobody can open it again. */
  private async erase(): Promise<void> {
    this.erased = true;
    this.closeWhere(() => true, "room deleted");
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    this.doc?.destroy();
    this.doc = null;
    this.awareness = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    migrateSchema(this.ctx.storage.sql);
    upsertMeta(this.ctx.storage.sql, { expired: true });
  }

  /** Closes people who came by link when links may no longer do what they do. */
  private closeLinksOver(policy: RoomMetaRow["linkPolicy"]): void {
    if (policy === "edit") return;
    this.closeWhere(
      (s) => !s.memberId && (policy === "off" || s.role !== "view"),
      "room moved to a team",
    );
  }

  private async bootstrap(request: Request, roomId: string): Promise<Response> {
    const secret = this.env.AI_ADMISSION_SECRET?.trim() || requireRoomSecret(this.env);
    if (request.headers.get("x-vimtex-internal")?.trim() !== secret) {
      return json(this.env, request, { error: "Unauthorized." }, 401);
    }
    const body = (await request.json()) as {
      editSecretHash?: string;
      ownerHash?: string;
      updateBase64?: string;
      snapshot?: { label?: string; kind?: string };
      expiresAt?: number | null;
    };
    if (!body.editSecretHash || !body.updateBase64) {
      return json(this.env, request, { error: "editSecretHash and updateBase64 required." }, 400);
    }
    this.ensureSchema();
    const update = Uint8Array.from(atob(body.updateBase64), (c) => c.charCodeAt(0));
    const defaultTtl = this.defaultTtlMs();
    upsertMeta(this.ctx.storage.sql, {
      editSecretHash: body.editSecretHash,
      editSecretLegacy: null,
      ownerHash: body.ownerHash,
      expiresAt:
        body.expiresAt !== undefined
          ? body.expiresAt
          : defaultTtl > 0
            ? Date.now() + defaultTtl
            : null,
    });
    const next = this.meta();
    if (next?.expiresAt) await this.ctx.storage.setAlarm(next.expiresAt);
    const doc = this.ensureDoc();
    Y.applyUpdate(doc, update);
    await this.flush();
    const snap = this.writeSnapshot(roomId, update, body.snapshot?.label || "Forked", {
      kind: body.snapshot?.kind || "named",
      skipDedupe: true,
    });
    return json(this.env, request, { ok: true, snapshot: snap }, 201);
  }

  private writeSnapshot(
    roomId: string,
    update: Uint8Array,
    label: string,
    opts: {
      kind?: string;
      createdBy?: SnapshotAuthor;
      skipDedupe?: boolean;
    } = {},
  ) {
    const text = decodeCodemirror(update);
    const contentHash = createHash("sha256")
      .update(text + sketchFingerprint(update), "utf8")
      .digest("hex")
      .slice(0, 16);
    if (!opts.skipDedupe) {
      const latest = latestSnapshotMatches(this.ctx.storage.sql, contentHash);
      if (latest) return this.snapshotJson(roomId, latest);
    }
    if (pinnedAreFull(this.ctx.storage.sql)) throw new Error(TOO_MANY_PINNED);
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
    const row = {
      id,
      label: (label || "").trim().slice(0, 80) || `Checkpoint ${new Date().toLocaleString()}`,
      createdAt: Date.now(),
      byteLength: update.byteLength,
      kind: opts.kind?.slice(0, MAX_KIND) || "manual",
      contentHash,
      charLength: text.length,
      createdByName: opts.createdBy?.name ?? null,
      createdByClientId: opts.createdBy?.clientId ?? null,
      createdByMember: opts.createdBy?.memberId ?? null,
      pinned: false,
      update,
    };
    insertSnapshot(this.ctx.storage.sql, row);
    enforceSnapshotRetention(this.ctx.storage.sql);
    logEvent("vimtex.snapshot", {
      action: "create",
      snapId: id,
      kind: row.kind,
      charLength: row.charLength,
      byteLength: row.byteLength,
    });
    const stored = readSnapshot(this.ctx.storage.sql, id) ?? { ...row, update: update.buffer };
    return this.snapshotJson(roomId, stored);
  }

  private snapshotJson(
    roomId: string,
    snap: {
      id: string;
      label: string;
      createdAt: number;
      byteLength: number;
      kind: string | null;
      contentHash: string | null;
      charLength: number | null;
      createdByName?: string | null;
      createdByClientId?: number | null;
      createdByMember?: string | null;
      pinned: boolean;
    },
  ) {
    return {
      id: snap.id,
      roomId,
      label: snap.label,
      createdAt: snap.createdAt,
      byteLength: snap.byteLength,
      kind: snap.kind || undefined,
      contentHash: snap.contentHash || undefined,
      charLength: snap.charLength ?? undefined,
      pinned: snap.pinned,
      ...(snap.createdByName || snap.createdByClientId
        ? {
            createdBy: {
              name: snap.createdByName || undefined,
              clientId: snap.createdByClientId || undefined,
              memberId: snap.createdByMember || undefined,
            },
          }
        : {}),
    };
  }
}
