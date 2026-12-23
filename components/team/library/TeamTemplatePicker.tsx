"use client";

import { useEffect, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import type { TeamTemplate } from "@/lib/team/library";
import { teamInAddress } from "@/lib/team/library-client";
import { can } from "@/lib/team/policy";
import { useStartFromTemplate } from "./useStartFromTemplate";

/** The team's templates in the new-sheet picker. Shows nothing outside a team room. */
export function TeamTemplatePicker() {
  const [found, setFound] = useState<{ team: TeamInfo; templates: TeamTemplate[] } | null>(null);
  useEffect(() => {
    const id = teamInAddress();
    if (!id) return;
    const stop = new AbortController();
    Promise.all([
      teamFetch<TeamInfo>(id, "", { signal: stop.signal }),
      teamFetch<{ templates: TeamTemplate[] }>(id, "/library/templates", { signal: stop.signal }),
    ]).then(
      ([team, { templates }]) => setFound({ team, templates }),
      // Not signed in to the team here: the ordinary templates are enough.
      () => {},
    );
    return () => stop.abort();
  }, []);

  if (!found || found.templates.length === 0) return null;
  if (!can(found.team.me.role, "room.add", found.team.settings)) return null;
  return <Choices {...found} />;
}

function Choices({ team, templates }: { team: TeamInfo; templates: TeamTemplate[] }) {
  const { start, busy, error, dialog } = useStartFromTemplate(team.id);
  return (
    <section aria-label={`Templates of ${team.name}`} className="mt-5">
      <p className="text-sm text-body">
        From {team.name}. The new sheet opens as a room of the team.
      </p>
      <div className="mt-2 max-h-[min(40vh,14rem)] overflow-y-auto">
        {templates.map((template, index) => (
          <button
            key={template.id}
            type="button"
            disabled={busy !== null}
            onClick={() => void start(template)}
            className={`block w-full px-3 py-2.5 text-left outline-none transition-colors hover:bg-canvas-mid focus-visible:bg-canvas-mid ${
              index > 0 ? "border-t border-hairline" : ""
            }`}
          >
            <span className="block truncate text-sm text-ink">{template.title}</span>
            <span className="vt-caption block truncate text-mute">
              {busy === template.id ? "Making the room…" : template.note || `By ${template.createdBy}`}
            </span>
          </button>
        ))}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-error">
          {error}
        </p>
      ) : null}
      {dialog}
    </section>
  );
}
