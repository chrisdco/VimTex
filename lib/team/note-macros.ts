/**
 * Writing the team's macros into the note, so that people who open it by link,
 * or in another app, can read it without the team.
 */
import type { WorkspaceController } from "../workspace-controller";
import { writeMacrosEdit } from "../macros";
import { equationsOf } from "../render-note";
import { planNoteMacros } from "../shared-macros";
import { notify } from "../toasts";

const WRITE_EVENT = "vimtex:write-team-macros";

function plan(note: string) {
  return planNoteMacros(() => equationsOf(note));
}

function list(names: string[]): string {
  const shown = names.slice(0, 3).map((name) => `\\${name}`);
  return names.length > 3 ? `${shown.join(", ")} and ${names.length - 3} more` : shown.join(", ");
}

/** What can be done for this note, in words, or null when nothing is needed. */
export function noteMacrosOffer(note: string): string | null {
  const next = plan(note);
  if (!next) return null;
  return next.update
    ? `Update ${list(next.names)} in the note`
    : `Write ${list(next.names)} into the note`;
}

/** Asks the open room to do it. */
export function writeTeamMacros(): void {
  window.dispatchEvent(new Event(WRITE_EVENT));
}

export function onWriteTeamMacros(workspace: WorkspaceController): () => void {
  const write = () => {
    const note = workspace.getText();
    const next = plan(note);
    if (!next || workspace.readOnly) return;
    const { from, to, insert } = writeMacrosEdit(note, next.macros);
    workspace.transact((text) => {
      text.delete(from, to - from);
      text.insert(from, insert);
    });
    notify.success(
      next.update
        ? "The note now uses the team's newest macros."
        : "The macros are at the end of the note. People with a link can read it now.",
    );
  };
  window.addEventListener(WRITE_EVENT, write);
  return () => window.removeEventListener(WRITE_EVENT, write);
}
