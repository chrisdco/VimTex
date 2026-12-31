import { Buffer } from "node:buffer";
import { ROOMS_NEED_TEAM } from "../../../lib/team/contract";
import { handleAiAdmit } from "./ai-admit";
import {
  createEditSecret,
  hashEditSecret,
  requireRoomSecret,
} from "./auth";
import { corsHeaders, json, originAllowed } from "./cors";
import {
  MAX_BODY_BYTES,
  MAX_VERSION_BODY_BYTES,
  TOO_MANY_GUESSES,
  TOO_MANY_NEW_ROOMS,
  joinAllowed,
  logEvent,
  roomMakingAllowed,
  unlockAllowed,
} from "./constants";
import { bytesToBase64, encodeCodemirror } from "./yjs-protocol";
import { RoomObject } from "./room-object";
import { routeTeam, storageAnswers, TeamObject } from "./team-object";

export { RoomObject, TeamObject };

const ROOM_ID = /^[a-zA-Z0-9_-]{4,64}$/;
const SNAP_ID = /^[a-zA-Z0-9_-]{4,64}$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      requireRoomSecret(env);
    } catch {
      return json(env, request, { error: "ROOM_SECRET is not configured." }, 503);
    }

    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(env, request.headers.get("Origin")),
      });
    }

    if (url.pathname === "/healthz") {
      const storage = await storageAnswers(env);
      return json(
        env,
        request,
        {
          ok: storage,
          service: "vimtex-collab",
          version: env.WORKER_VERSION || "dev",
          originsConfigured: Boolean(env.ALLOWED_ORIGINS?.trim()),
          storage,
        },
        storage ? 200 : 503,
      );
    }

    if (url.pathname === "/internal/ai/admit") {
      return handleAiAdmit(request, env);
    }

    const origin = request.headers.get("Origin");
    if (request.headers.get("Upgrade") === "websocket") {
      if (!originAllowed(origin, env)) {
        return json(env, request, { error: "Origin not allowed." }, 403);
      }
      const wsMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]{4,64})$/);
      if (!wsMatch?.[1] || !ROOM_ID.test(wsMatch[1])) {
        return json(env, request, { error: "Invalid room id." }, 400);
      }
      if (!(await joinAllowed(env, request))) {
        return json(env, request, { error: "Too many connections. Wait a minute." }, 429);
      }
      const stub = env.ROOM.get(env.ROOM.idFromName(wsMatch[1]));
      return stub.fetch(request);
    }

    if (/^\/api\/teams(\/|$)/.test(url.pathname)) return routeTeam(request, env, url);

    const api = url.pathname.match(
      /^\/api\/rooms\/([a-zA-Z0-9_-]{4,64})(?:\/(.*))?$/,
    );
    if (!api?.[1] || !ROOM_ID.test(api[1])) {
      return json(env, request, { error: "Not found." }, 404);
    }
    const roomId = api[1];
    const rest = api[2] ?? "";

    // Only this Worker's own objects use these, and they don't come through here.
    if (rest.startsWith("internal/")) {
      return json(env, request, { error: "Not found." }, 404);
    }

    const sized = await withinSize(
      request,
      rest.startsWith("snapshots") ? MAX_VERSION_BODY_BYTES : MAX_BODY_BYTES,
    );
    if (!sized) return json(env, request, { error: "That request is too large." }, 413);

    const forkMatch = rest.match(/^snapshots\/([a-zA-Z0-9_-]{4,64})\/fork$/);
    if (forkMatch && request.method === "POST") {
      return handleFork(sized, env, roomId, forkMatch[1]);
    }

    if (rest === "unlock" && !(await unlockAllowed(env, request, roomId))) {
      return json(env, request, { error: TOO_MANY_GUESSES }, 429);
    }

    const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
    return stub.fetch(sized);
  },
};

/**
 * The request with its body read, or null when that is over `max`. Counted here
 * because a room that runs out of memory drops everyone in it.
 */
async function withinSize(request: Request, max: number): Promise<Request | null> {
  if (!request.body) return request;
  if (Number(request.headers.get("content-length")) > max) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const { method, headers } = request;
  return new Request(request.url, { method, headers, body: Buffer.concat(chunks) });
}

async function handleFork(
  request: Request,
  env: Env,
  sourceRoomId: string,
  snapId: string,
): Promise<Response> {
  if (!SNAP_ID.test(snapId)) {
    return json(env, request, { error: "Invalid id." }, 400);
  }
  if (env.ROOM_CREATE === "team") {
    return json(env, request, { error: ROOMS_NEED_TEAM }, 403);
  }
  const source = env.ROOM.get(env.ROOM.idFromName(sourceRoomId));
  const preview = await source.fetch(
    new Request(
      `https://room/api/rooms/${sourceRoomId}/internal/export/${snapId}`,
      {
        method: "POST",
        headers: request.headers,
      },
    ),
  );
  if (!preview.ok) {
    return new Response(preview.body, {
      status: preview.status,
      headers: preview.headers,
    });
  }
  const data = (await preview.json()) as {
    text?: string;
    updateBase64?: string;
    meta?: { label?: string };
  };
  if (typeof data.text !== "string") {
    return json(env, request, { error: "Snapshot not found." }, 404);
  }

  if (!(await roomMakingAllowed(env, request))) {
    return json(env, request, { error: TOO_MANY_NEW_ROOMS }, 429);
  }

  let createdBy: { name?: string; clientId?: number } | undefined;
  try {
    const body = (await request.json()) as {
      createdBy?: { name?: string; clientId?: number };
    };
    if (body.createdBy && typeof body.createdBy === "object") {
      createdBy = body.createdBy;
    }
  } catch {
    // empty ok
  }

  const newRoomId = crypto.getRandomValues(new Uint8Array(8)).reduce(
    (acc, b) => acc + b.toString(16).padStart(2, "0"),
    "",
  );
  const edit = createEditSecret();
  const owner = createEditSecret();
  const dest = env.ROOM.get(env.ROOM.idFromName(newRoomId));
  const updateBase64 =
    data.updateBase64 ?? bytesToBase64(encodeCodemirror(data.text));
  const internal =
    env.AI_ADMISSION_SECRET?.trim() || requireRoomSecret(env);
  const boot = await dest.fetch(
    new Request(`https://room/api/rooms/${newRoomId}/internal/bootstrap`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-vimtex-internal": internal,
      },
      body: JSON.stringify({
        editSecretHash: hashEditSecret(edit),
        ownerHash: hashEditSecret(owner),
        updateBase64,
        snapshot: {
          label: `Forked from ${data.meta?.label || "checkpoint"}`.slice(0, 80),
          kind: "named",
          createdBy,
        },
      }),
    }),
  );
  if (!boot.ok) {
    logEvent("vimtex.snapshot", { action: "fork", ok: false, error: "seed" });
    return json(env, request, { error: "Could not create forked room." }, 500);
  }
  const bootBody = (await boot.json()) as {
    snapshot?: { id: string; label: string };
  };
  logEvent("vimtex.snapshot", {
    action: "fork",
    ok: true,
    charLength: data.text.length,
  });
  return json(
    env,
    request,
    {
      roomId: newRoomId,
      edit,
      owner,
      snapshot: bootBody.snapshot || { id: "fork", label: "Forked" },
      sourceSnapId: snapId,
      charLength: data.text.length,
    },
    201,
  );
}
