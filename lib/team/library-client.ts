import { TEAM_ID_PATTERN } from "./contract";

/** The team of the open room, as `/?room=…&team=…` names it. */
export function teamInAddress(): string | null {
  if (typeof window === "undefined") return null;
  const id = new URLSearchParams(window.location.search).get("team") ?? "";
  return TEAM_ID_PATTERN.test(id) ? id : null;
}
