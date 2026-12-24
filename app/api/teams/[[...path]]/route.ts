import { teamRequest } from "@/lib/team/server/node";

export const runtime = "nodejs";

/**
 * Teams on the plain Node server (npm run dev, or your own machine). When
 * ROOM_SERVICE_ORIGIN is set these paths go to the Worker instead.
 */
async function handle(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  return teamRequest(request, (await context.params).path ?? []);
}

export { handle as DELETE, handle as GET, handle as PATCH, handle as POST };
