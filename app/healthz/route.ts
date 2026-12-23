import { storageAnswers } from "@/lib/team/server/node";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 200 when this server can do its work, 503 when it can't. Says nothing about teams or rooms. */
export async function GET() {
  const origin = process.env.ROOM_SERVICE_ORIGIN?.replace(/\/$/, "");
  // Rooms and teams live on the Worker then, so its answer is the one that matters.
  const storage = origin
    ? await fetch(`${origin}/healthz`, { cache: "no-store", signal: AbortSignal.timeout(3000) }).then(
        (res) => res.ok,
        () => false,
      )
    : storageAnswers();
  return Response.json(
    { ok: storage, service: "vimtex", storage },
    { status: storage ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
