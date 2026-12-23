"use client";

import { SafeSvg } from "@/components/SafeSvg";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { noteMacrosOffer, writeTeamMacros } from "@/lib/team/note-macros";

/** In the share menu, only when the note uses macros that people with a link don't have. */
export function WriteMacrosItem({ onDone }: { onDone: () => void }) {
  const offer = noteMacrosOffer(useWorkspace()?.getText() ?? "");
  if (!offer) return null;
  return (
    <button
      type="button"
      role="menuitem"
      className="vt-share-menu__item"
      title="People who open a link don't have the team's macros. This puts the definitions at the end of the note, as comments."
      onClick={() => {
        writeTeamMacros();
        onDone();
      }}
    >
      <SafeSvg width={14} height={14} viewBox="0 0 16 16" fill="none" aria-hidden>
        <path
          d="M6 3 2.5 13M8.5 5.5h5M8.5 8.5h5M8.5 11.5h3"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </SafeSvg>
      {offer}
    </button>
  );
}
