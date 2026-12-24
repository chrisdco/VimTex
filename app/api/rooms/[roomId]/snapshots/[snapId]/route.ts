import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import * as Y from "yjs";
import { carrySketches } from "@/lib/sketch-carry";

export const runtime = "nodejs";

const require = createRequire(import.meta.url);
const {
  readSnapshotUpdate,
  readSnapshotText,
  readSnapshotMeta,
  updateSnapshotMeta,
  deleteSnapshot,
  listSnapshots,
  createSnapshot,
  logSnapshotEvent,
  restoreLiveCodemirror,
} = require("../../../../../../scripts/y-ws/room-snapshots.js") as {
  readSnapshotUpdate: (roomId: string, id: string) => Uint8Array | null;
  readSnapshotText: (roomId: string, id: string) => string | null;
  readSnapshotMeta: (roomId: string, id: string) => SnapshotMeta | null;
  updateSnapshotMeta: (
    roomId: string,
    id: string,
    patch: { label?: string; pinned?: boolean },
  ) => SnapshotMeta | null;
  deleteSnapshot: (roomId: string, id: string) => boolean;
  listSnapshots: (roomId: string) => Array<{ id: string }>;
  createSnapshot: (
    roomId: string,
    update: Uint8Array,
    label?: string,
    opts?: { kind?: string; skipDedupe?: boolean; createdBy?: object },
  ) => SnapshotMeta;
  logSnapshotEvent: (
    action: string,
    fields: Record<string, unknown>,
  ) => void;
  restoreLiveCodemirror: (
    roomId: string,
    text: string,
    also?: (doc: Y.Doc) => void,
  ) => string;
};
const { loadYDoc } = require("../../../../../../scripts/y-ws/utils.js") as {
  loadYDoc: (roomId: string) => Promise<Y.Doc>;
};
const {
  parseSnapshotCredentials,
  authorizeSnapshotRead,
  authorizeSnapshotWrite,
  snapshotAuthor,
} = require("../../../../../../scripts/y-ws/snapshot-access.js") as {
  parseSnapshotCredentials: (req: Request) => SnapshotCredentials;
  authorizeSnapshotRead: (
    roomId: string,
    creds: SnapshotCredentials,
  ) => AuthResult;
  authorizeSnapshotWrite: (
    roomId: string,
    creds: SnapshotCredentials,
  ) => AuthResult;
  snapshotAuthor: (auth: AuthResult) => object | undefined;
};

type SnapshotMeta = {
  id: string;
  roomId: string;
  label: string;
  createdAt: number;
  byteLength: number;
  kind?: string;
  contentHash?: string;
  charLength?: number;
  pinned?: boolean;
};

type SnapshotCredentials = {
  edit?: string;
  view?: string;
  auth?: string;
};

type AuthResult =
  | { ok: true; member?: { id: string; name: string } }
  | { ok: false; status: number; error: string };

const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]{4,64}$/;
const SNAP_ID_PATTERN = /^[a-zA-Z0-9_-]{4,64}$/;

type RouteContext = {
  params: Promise<{ roomId: string; snapId: string }>;
};

function findSnapshotMeta(
  roomId: string,
  snapId: string,
): SnapshotMeta | null {
  return readSnapshotMeta(roomId, snapId);
}

export async function GET(_req: Request, context: RouteContext) {
  const { roomId: rawRoom, snapId: rawSnap } = await context.params;
  const roomId = decodeURIComponent(rawRoom ?? "").trim();
  const snapId = decodeURIComponent(rawSnap ?? "").trim();
  if (!ROOM_ID_PATTERN.test(roomId) || !SNAP_ID_PATTERN.test(snapId)) {
    return NextResponse.json({ error: "Invalid id." }, { status: 400 });
  }

  const creds = parseSnapshotCredentials(_req);
  const auth = authorizeSnapshotRead(roomId, creds);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const meta = findSnapshotMeta(roomId, snapId);
  if (!meta) {
    return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
  }
  const text = readSnapshotText(roomId, snapId);
  if (text == null) {
    return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
  }
  return NextResponse.json({ meta, text, length: text.length });
}

export async function POST(req: Request, context: RouteContext) {
  const { roomId: rawRoom, snapId: rawSnap } = await context.params;
  const roomId = decodeURIComponent(rawRoom ?? "").trim();
  const snapId = decodeURIComponent(rawSnap ?? "").trim();
  if (!ROOM_ID_PATTERN.test(roomId) || !SNAP_ID_PATTERN.test(snapId)) {
    return NextResponse.json({ error: "Invalid id." }, { status: 400 });
  }

  const creds = parseSnapshotCredentials(req);
  const auth = authorizeSnapshotWrite(roomId, creds);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(req.url);
  const action = url.searchParams.get("action") || "restore";

  if (action === "delete") {
    if (!deleteSnapshot(roomId, snapId)) {
      return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, snapshots: listSnapshots(roomId) });
  }

  let checkpointCurrent = false;
  let currentText: string | undefined;
  try {
    const body = (await req.json()) as {
      checkpointCurrent?: boolean;
      currentText?: string;
    };
    checkpointCurrent = Boolean(body.checkpointCurrent);
    if (typeof body.currentText === "string") currentText = body.currentText;
  } catch {
    // empty body ok
  }

  const live = await loadYDoc(roomId);
  if (checkpointCurrent && typeof currentText === "string") {
    const preDoc = new Y.Doc();
    try {
      if (currentText.length > 0) {
        preDoc.getText("codemirror").insert(0, currentText);
        carrySketches(live, preDoc, currentText);
      }
      const update = Y.encodeStateAsUpdate(preDoc);
      createSnapshot(roomId, update, "Pre-restore checkpoint", {
        kind: "pre_restore",
        skipDedupe: true,
        createdBy: snapshotAuthor(auth),
      });
    } finally {
      preDoc.destroy();
    }
  }

  const update = readSnapshotUpdate(roomId, snapId);
  if (!update) {
    return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
  }

  const snapshotDoc = new Y.Doc();
  Y.applyUpdate(snapshotDoc, update);
  const restoredText = snapshotDoc.getText("codemirror").toString();
  restoreLiveCodemirror(roomId, restoredText, (doc) =>
    carrySketches(snapshotDoc, doc, restoredText),
  );
  snapshotDoc.destroy();

  const restoredMeta = findSnapshotMeta(roomId, snapId);
  logSnapshotEvent("restore", {
    roomId,
    snapId,
    kind: restoredMeta?.kind,
    charLength: restoredText.length,
    byteLength: restoredMeta?.byteLength,
    pinned: restoredMeta?.pinned,
  });

  return NextResponse.json({
    ok: true,
    text: restoredText,
    length: restoredText.length,
    applied: true,
  });
}

export async function PATCH(req: Request, context: RouteContext) {
  const { roomId: rawRoom, snapId: rawSnap } = await context.params;
  const roomId = decodeURIComponent(rawRoom ?? "").trim();
  const snapId = decodeURIComponent(rawSnap ?? "").trim();
  if (!ROOM_ID_PATTERN.test(roomId) || !SNAP_ID_PATTERN.test(snapId)) {
    return NextResponse.json({ error: "Invalid id." }, { status: 400 });
  }

  const creds = parseSnapshotCredentials(req);
  const auth = authorizeSnapshotWrite(roomId, creds);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let label: string | undefined;
  let pinned: boolean | undefined;
  try {
    const body = (await req.json()) as { label?: unknown; pinned?: unknown };
    if (typeof body.label === "string") label = body.label;
    if (typeof body.pinned === "boolean") pinned = body.pinned;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (label === undefined && pinned === undefined) {
    return NextResponse.json(
      { error: "Provide label and/or pinned." },
      { status: 400 },
    );
  }

  const meta = updateSnapshotMeta(roomId, snapId, { label, pinned });
  if (!meta) {
    return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
  }
  return NextResponse.json({ snapshot: meta });
}

export async function DELETE(req: Request, context: RouteContext) {
  const { roomId: rawRoom, snapId: rawSnap } = await context.params;
  const roomId = decodeURIComponent(rawRoom ?? "").trim();
  const snapId = decodeURIComponent(rawSnap ?? "").trim();
  if (!ROOM_ID_PATTERN.test(roomId) || !SNAP_ID_PATTERN.test(snapId)) {
    return NextResponse.json({ error: "Invalid id." }, { status: 400 });
  }

  const creds = parseSnapshotCredentials(req);
  const auth = authorizeSnapshotWrite(roomId, creds);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  if (!deleteSnapshot(roomId, snapId)) {
    return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
