/** One JSON line per team request. Nothing about who asked or what was in it. */
import { randomBytes } from "node:crypto";

export type RequestLine = {
  method: string;
  /** The route with ids replaced, for example "rooms/:id/pass". */
  route: string;
  status: number;
  ms: number;
  requestId: string;
};

/** Short enough to read out loud. */
export const newRequestId = () => randomBytes(5).toString("hex");

export function logRequest(line: RequestLine, crash?: unknown): void {
  console.log(JSON.stringify({ event: "vimtex.team.request", ...line }));
  if (crash === undefined) return;
  console.error(
    JSON.stringify({
      event: "vimtex.team.error",
      requestId: line.requestId,
      route: line.route,
      error: crash instanceof Error ? (crash.stack ?? crash.name) : typeof crash,
    }),
  );
}
