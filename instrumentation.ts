/** Runs once when the Next.js server starts. */
export async function register() {
  // With ROOM_SERVICE_ORIGIN set, teams live on the Worker and its alarms do this.
  if (process.env.NEXT_RUNTIME === "nodejs" && !process.env.ROOM_SERVICE_ORIGIN) {
    const { resumeTeams } = await import("./lib/team/server/node");
    resumeTeams();
  }
}
