import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import * as Y from "yjs";
import { carrySketches } from "@/lib/sketch-carry";

export const runtime = "nodejs";

const require = createRequire(import.meta.url);
const { loadYDoc } = require("../../../../../scripts/y-ws/utils.js") as {
  loadYDoc: (name: string) => Promise<Y.Doc>;
};
const {
  listSnapshots,
  querySnapshots,
  createSnapshot,
} = require("../../../../../scripts/y-ws/room-snapshots.js") as {
  listSnapshots: (roomId: string) => SnapshotMeta[];
  querySnapshots: (
    roomId: string,
    opts?: { limit?: number; offset?: number; q?: string },
  ) => {
    snapshots: SnapshotMeta[];
    total: number;
    limit: number;
    offset: number;
    q: string;
  };
  createSnapshot: (
    roomId: string,
    update: Uint8Array,
    label?: string,
    opts?: {
      kind?: string;
      createdBy?: SnapshotAuthor;
    },
  ) => SnapshotMeta;
};
const {
  parseSnapshotCredentials,
  authorizeSnapshotRead,
  authorizeSnapshotWrite,
  snapshotAuthor,
} = require("../../../../../scripts/y-ws/snapshot-access.js") as {
  parseSnapshotCredentials: (req: Request) => SnapshotCredentials;
  authorizeSnapshotRead: (
    roomId: string,
    creds: SnapshotCredentials,
  ) => AuthResult;
  authorizeSnapshotWrite: (
    roomId: string,
    creds: SnapshotCredentials,
  ) => AuthResult;
  snapshotAuthor: (auth: AuthResult, typed?: unknown) => SnapshotAuthor | undefined;
};

type SnapshotKind =
  | "manual"
  | "pre_ai"
  | "pre_restore"
  | "auto_idle"
  | "auto_interval"
  | "named";

/** `memberId` is there only when a team pass proved who it was. */
type SnapshotAuthor = { name?: string; clientId?: number; memberId?: string };

type SnapshotMeta = {
  id: string;
  roomId: string;
  label: string;
  createdAt: number;
  byteLength: number;
  kind?: SnapshotKind;
  contentHash?: string;
  charLength?: number;
  createdBy?: SnapshotAuthor;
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

type RouteContext = {
  params: Promise<{ roomId: string }>;
};

function parseRoomId(raw: string | undefined): string | null {
  const roomId = decodeURIComponent(raw ?? "").trim();
  return ROOM_ID_PATTERN.test(roomId) ? roomId : null;
}

export async function GET(req: Request, context: RouteContext) {
  const roomId = parseRoomId((await context.params).roomId);
  if (!roomId) {
    return NextResponse.json({ error: "Invalid room id." }, { status: 400 });
  }
  const creds = parseSnapshotCredentials(req);
  const auth = authorizeSnapshotRead(roomId, creds);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const wantsPage =
    limitRaw != null || offsetRaw != null || q.trim().length > 0;

  if (!wantsPage) {
    return NextResponse.json({ snapshots: listSnapshots(roomId) });
  }

  const page = querySnapshots(roomId, {
    q,
    limit: limitRaw != null ? Number(limitRaw) : 50,
    offset: offsetRaw != null ? Number(offsetRaw) : 0,
  });
  return NextResponse.json(page);
}

export async function POST(req: Request, context: RouteContext) {
  const roomId = parseRoomId((await context.params).roomId);
  if (!roomId) {
    return NextResponse.json({ error: "Invalid room id." }, { status: 400 });
  }
  const creds = parseSnapshotCredentials(req);
  const auth = authorizeSnapshotWrite(roomId, creds);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let label = "";
  let text: string | undefined;
  let kind: SnapshotKind | undefined;
  let typed: unknown;
  try {
    const body = (await req.json()) as {
      label?: string;
      text?: string;
      kind?: SnapshotKind;
      createdBy?: unknown;
    };
    if (typeof body.label === "string") label = body.label;
    if (typeof body.text === "string") text = body.text;
    if (typeof body.kind === "string") kind = body.kind;
    typed = body.createdBy;
  } catch {
    // empty body ok
  }

  let update: Uint8Array;
  if (typeof text === "string") {
    const snapDoc = new Y.Doc();
    try {
      if (text.length > 0) {
        snapDoc.getText("codemirror").insert(0, text);
        carrySketches(await loadYDoc(roomId), snapDoc, text);
      }
      update = Y.encodeStateAsUpdate(snapDoc);
    } finally {
      snapDoc.destroy();
    }
  } else {
    const doc = await loadYDoc(roomId);
    update = Y.encodeStateAsUpdate(doc);
  }
  let meta;
  try {
    meta = createSnapshot(roomId, update, label, {
      kind,
      createdBy: snapshotAuthor(auth, typed),
    });
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (code === "SNAPSHOT_HARD_CAP") {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Too many pinned checkpoints.",
        },
        { status: 507 },
      );
    }
    throw err;
  }
  return NextResponse.json({ snapshot: meta }, { status: 201 });
}
