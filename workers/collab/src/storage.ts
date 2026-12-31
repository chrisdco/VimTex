import {
  DEDUPE_WINDOW_MS,
  MAX_SNAPSHOTS_HARD_CAP,
  MAX_UNPINNED_SNAPSHOTS,
} from "./constants";

export const SCHEMA_VERSION = 1;

export type RoomMetaRow = {
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  passwordHash: string | null;
  editSecretHash: string | null;
  editSecretLegacy: string | null;
  schemaVersion: number;
  expired: boolean;
  /** Set while the room belongs to a team. */
  teamId: string | null;
  /** What plain links may still do in a team room. */
  linkPolicy: "off" | "view" | "edit";
  /** Raised to make every earlier view link stop working. */
  linkEpoch: number;
  /** A team room whose expiry moves forward while it is used. */
  autoRenew: boolean;
  /** Who may change the password and expiry, or move the room. Null in a team's rooms and older ones. */
  ownerHash: string | null;
};

export type SnapshotRow = {
  id: string;
  label: string;
  createdAt: number;
  byteLength: number;
  kind: string | null;
  contentHash: string | null;
  charLength: number | null;
  createdByName: string | null;
  createdByClientId: number | null;
  /** Set only when a team pass proved who it was. */
  createdByMember: string | null;
  pinned: boolean;
  update: ArrayBuffer;
};

export function migrateSchema(sql: SqlStorage): void {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS room_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER,
      password_hash TEXT,
      edit_secret_hash TEXT,
      edit_secret_legacy TEXT,
      schema_version INTEGER NOT NULL DEFAULT 1,
      expired INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS yjs_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      update_blob BLOB NOT NULL,
      updated_at INTEGER NOT NULL,
      byte_length INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snapshots (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      byte_length INTEGER NOT NULL,
      kind TEXT,
      content_hash TEXT,
      char_length INTEGER,
      created_by_name TEXT,
      created_by_client_id INTEGER,
      created_by_member TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      update_blob BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pass_floor (
      member_id TEXT PRIMARY KEY,
      issued_after INTEGER NOT NULL
    );
  `);
  const columnsOf = (table: "room_meta" | "snapshots") =>
    new Set(
      sql
        .exec(`PRAGMA table_info(${table})`)
        .toArray()
        .map((c) => String(c.name)),
    );
  if (!columnsOf("snapshots").has("created_by_member")) {
    sql.exec(`ALTER TABLE snapshots ADD COLUMN created_by_member TEXT`);
  }
  const columns = columnsOf("room_meta");
  for (const [name, type] of [
    ["team_id", "TEXT"],
    ["link_policy", "TEXT NOT NULL DEFAULT 'edit'"],
    ["link_epoch", "INTEGER NOT NULL DEFAULT 0"],
    ["auto_renew", "INTEGER NOT NULL DEFAULT 0"],
    ["owner_hash", "TEXT"],
  ] as const) {
    if (!columns.has(name)) sql.exec(`ALTER TABLE room_meta ADD COLUMN ${name} ${type}`);
  }
}

/** Stands for every member, for a room in the team's trash. */
export const EVERYONE = "*";

/** Passes issued to this member up to now are refused from here on. */
export function raisePassFloor(sql: SqlStorage, memberId: string, now: number, keepMs: number): void {
  sql.exec(`DELETE FROM pass_floor WHERE issued_after < ?`, now - keepMs);
  sql.exec(
    `INSERT INTO pass_floor (member_id, issued_after) VALUES (?, ?)
     ON CONFLICT(member_id) DO UPDATE SET issued_after = excluded.issued_after`,
    memberId,
    now,
  );
}

export function passFloor(sql: SqlStorage, memberId: string): number {
  const row = sql
    .exec(
      `SELECT MAX(issued_after) AS issued_after FROM pass_floor WHERE member_id IN (?, ?)`,
      memberId,
      EVERYONE,
    )
    .toArray()[0];
  return Number(row?.issued_after ?? 0);
}

export function readMeta(sql: SqlStorage): RoomMetaRow | null {
  const row = sql
    .exec(
      `SELECT created_at, updated_at, expires_at, password_hash, edit_secret_hash,
              edit_secret_legacy, schema_version, expired,
              team_id, link_policy, link_epoch, auto_renew, owner_hash
       FROM room_meta WHERE id = 1`,
    )
    .toArray()[0] as
    | {
        created_at: number;
        updated_at: number;
        expires_at: number | null;
        password_hash: string | null;
        edit_secret_hash: string | null;
        edit_secret_legacy: string | null;
        schema_version: number;
        expired: number;
        team_id: string | null;
        link_policy: RoomMetaRow["linkPolicy"];
        link_epoch: number;
        auto_renew: number;
        owner_hash: string | null;
      }
    | null;
  if (!row) return null;
  return {
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    passwordHash: row.password_hash,
    editSecretHash: row.edit_secret_hash,
    editSecretLegacy: row.edit_secret_legacy,
    schemaVersion: Number(row.schema_version) || SCHEMA_VERSION,
    expired: Boolean(row.expired),
    teamId: row.team_id,
    linkPolicy: row.link_policy,
    linkEpoch: Number(row.link_epoch),
    autoRenew: Boolean(row.auto_renew),
    ownerHash: row.owner_hash,
  };
}

export function upsertMeta(
  sql: SqlStorage,
  patch: Partial<RoomMetaRow> & { createdAt?: number },
): RoomMetaRow {
  const prev = readMeta(sql);
  const now = Date.now();
  const next: RoomMetaRow = {
    createdAt: prev?.createdAt ?? patch.createdAt ?? now,
    updatedAt: now,
    expiresAt:
      patch.expiresAt !== undefined ? patch.expiresAt : (prev?.expiresAt ?? null),
    passwordHash:
      patch.passwordHash !== undefined
        ? patch.passwordHash
        : (prev?.passwordHash ?? null),
    editSecretHash:
      patch.editSecretHash !== undefined
        ? patch.editSecretHash
        : (prev?.editSecretHash ?? null),
    editSecretLegacy:
      patch.editSecretLegacy !== undefined
        ? patch.editSecretLegacy
        : (prev?.editSecretLegacy ?? null),
    schemaVersion: SCHEMA_VERSION,
    expired: patch.expired ?? prev?.expired ?? false,
    teamId: patch.teamId !== undefined ? patch.teamId : (prev?.teamId ?? null),
    linkPolicy: patch.linkPolicy ?? prev?.linkPolicy ?? "edit",
    linkEpoch: patch.linkEpoch ?? prev?.linkEpoch ?? 0,
    autoRenew: patch.autoRenew ?? prev?.autoRenew ?? false,
    ownerHash: patch.ownerHash !== undefined ? patch.ownerHash : (prev?.ownerHash ?? null),
  };
  sql.exec(
    `INSERT INTO room_meta (
      id, created_at, updated_at, expires_at, password_hash,
      edit_secret_hash, edit_secret_legacy, schema_version, expired,
      team_id, link_policy, link_epoch, auto_renew, owner_hash
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      updated_at = excluded.updated_at,
      expires_at = excluded.expires_at,
      password_hash = excluded.password_hash,
      edit_secret_hash = excluded.edit_secret_hash,
      edit_secret_legacy = excluded.edit_secret_legacy,
      schema_version = excluded.schema_version,
      expired = excluded.expired,
      team_id = excluded.team_id,
      link_policy = excluded.link_policy,
      link_epoch = excluded.link_epoch,
      auto_renew = excluded.auto_renew,
      owner_hash = excluded.owner_hash`,
    next.createdAt,
    next.updatedAt,
    next.expiresAt,
    next.passwordHash,
    next.editSecretHash,
    next.editSecretLegacy,
    next.schemaVersion,
    next.expired ? 1 : 0,
    next.teamId,
    next.linkPolicy,
    next.linkEpoch,
    next.autoRenew ? 1 : 0,
    next.ownerHash,
  );
  return next;
}

export function readYjsState(sql: SqlStorage): Uint8Array | null {
  const row = sql
    .exec(`SELECT update_blob FROM yjs_state WHERE id = 1`)
    .toArray()[0] as { update_blob: ArrayBuffer } | null;
  if (!row?.update_blob) return null;
  return new Uint8Array(row.update_blob);
}

export function writeYjsState(sql: SqlStorage, update: Uint8Array): void {
  sql.exec(
    `INSERT INTO yjs_state (id, update_blob, updated_at, byte_length)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       update_blob = excluded.update_blob,
       updated_at = excluded.updated_at,
       byte_length = excluded.byte_length`,
    update,
    Date.now(),
    update.byteLength,
  );
}

export function deleteYjsState(sql: SqlStorage): void {
  sql.exec(`DELETE FROM yjs_state`);
}

export type SnapshotMeta = Omit<SnapshotRow, "update">;

const SNAPSHOT_META_COLUMNS = `id, label, created_at, byte_length, kind, content_hash, char_length,
              created_by_name, created_by_client_id, created_by_member, pinned`;

/** Metadata only: loading every blob here could exceed the 128 MB memory limit. */
export function listSnapshots(sql: SqlStorage, limit?: number): SnapshotMeta[] {
  const rows = sql
    .exec(
      `SELECT ${SNAPSHOT_META_COLUMNS} FROM snapshots ORDER BY created_at DESC${
        limit ? ` LIMIT ${Math.max(1, Math.floor(limit))}` : ""
      }`,
    )
    .toArray() as Array<Record<string, unknown>>;
  return rows.map(rowToSnapshotMeta);
}

export function querySnapshots(
  sql: SqlStorage,
  opts: { limit?: number; offset?: number; q?: string } = {},
): {
  snapshots: SnapshotMeta[];
  total: number;
  limit: number;
  offset: number;
  q: string;
} {
  const q = (opts.q ?? "").trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, opts.limit ?? 50));
  const offset = Math.max(0, opts.offset ?? 0);
  const all = listSnapshots(sql);
  const filtered = q
    ? all.filter((s) => s.label.toLowerCase().includes(q))
    : all;
  return {
    snapshots: filtered.slice(offset, offset + limit),
    total: filtered.length,
    limit,
    offset,
    q: opts.q ?? "",
  };
}

export function publicSnapshot(
  row: SnapshotRow,
): Omit<SnapshotRow, "update"> {
  const { update: _update, ...rest } = row;
  return rest;
}

export function readSnapshot(
  sql: SqlStorage,
  id: string,
): SnapshotRow | null {
  const row = sql
    .exec(
      `SELECT id, label, created_at, byte_length, kind, content_hash, char_length,
              created_by_name, created_by_client_id, created_by_member, pinned, update_blob
       FROM snapshots WHERE id = ?`,
      id,
    )
    .toArray()[0] as Record<string, unknown> | null;
  return row ? rowToSnapshot(row) : null;
}

export function insertSnapshot(
  sql: SqlStorage,
  row: Omit<SnapshotRow, "update"> & { update: Uint8Array },
): void {
  sql.exec(
    `INSERT INTO snapshots (
      id, label, created_at, byte_length, kind, content_hash, char_length,
      created_by_name, created_by_client_id, created_by_member, pinned, update_blob
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.label,
    row.createdAt,
    row.byteLength,
    row.kind,
    row.contentHash,
    row.charLength,
    row.createdByName,
    row.createdByClientId,
    row.createdByMember,
    row.pinned ? 1 : 0,
    row.update,
  );
}

export function updateSnapshotMeta(
  sql: SqlStorage,
  id: string,
  patch: { label?: string; pinned?: boolean },
): SnapshotRow | null {
  const prev = readSnapshot(sql, id);
  if (!prev) return null;
  const label = patch.label !== undefined ? patch.label.slice(0, 80) : prev.label;
  const pinned = patch.pinned !== undefined ? patch.pinned : prev.pinned;
  sql.exec(
    `UPDATE snapshots SET label = ?, pinned = ? WHERE id = ?`,
    label,
    pinned ? 1 : 0,
    id,
  );
  return readSnapshot(sql, id);
}

export function deleteSnapshot(sql: SqlStorage, id: string): boolean {
  sql.exec(`DELETE FROM snapshots WHERE id = ?`, id);
  return true;
}

export function deleteAllSnapshots(sql: SqlStorage): void {
  sql.exec(`DELETE FROM snapshots`);
}

export const TOO_MANY_PINNED =
  "Too many pinned checkpoints. Unpin or delete some before saving another.";

/** Pinned versions are never dropped, so a new one would be the first to go. */
export function pinnedAreFull(sql: SqlStorage): boolean {
  return listSnapshots(sql).filter((s) => s.pinned).length >= MAX_SNAPSHOTS_HARD_CAP;
}

export function enforceSnapshotRetention(sql: SqlStorage): void {
  const snaps = listSnapshots(sql);
  const unpinned = snaps.filter((s) => !s.pinned);
  if (unpinned.length > MAX_UNPINNED_SNAPSHOTS) {
    for (const snap of unpinned.slice(MAX_UNPINNED_SNAPSHOTS)) {
      deleteSnapshot(sql, snap.id);
    }
  }
  const remaining = listSnapshots(sql);
  const overflow = remaining.length - MAX_SNAPSHOTS_HARD_CAP;
  if (overflow > 0) {
    const extra = remaining.filter((s) => !s.pinned).slice(-overflow);
    for (const snap of extra) deleteSnapshot(sql, snap.id);
  }
  if (listSnapshots(sql).length > MAX_SNAPSHOTS_HARD_CAP) {
    throw new Error(TOO_MANY_PINNED);
  }
}

export function latestSnapshotMatches(
  sql: SqlStorage,
  contentHash: string,
  now = Date.now(),
): SnapshotMeta | null {
  const latest = listSnapshots(sql, 1)[0];
  if (
    latest &&
    latest.contentHash === contentHash &&
    now - latest.createdAt < DEDUPE_WINDOW_MS
  ) {
    return latest;
  }
  return null;
}

function rowToSnapshot(row: Record<string, unknown>): SnapshotRow {
  return { ...rowToSnapshotMeta(row), update: row.update_blob as ArrayBuffer };
}

function rowToSnapshotMeta(row: Record<string, unknown>): SnapshotMeta {
  return {
    id: String(row.id),
    label: String(row.label),
    createdAt: Number(row.created_at),
    byteLength: Number(row.byte_length),
    kind: (row.kind as string | null) ?? null,
    contentHash: (row.content_hash as string | null) ?? null,
    charLength:
      row.char_length == null ? null : Number(row.char_length),
    createdByName: (row.created_by_name as string | null) ?? null,
    createdByClientId:
      row.created_by_client_id == null
        ? null
        : Number(row.created_by_client_id),
    createdByMember: (row.created_by_member as string | null) ?? null,
    pinned: Boolean(row.pinned),
  };
}
