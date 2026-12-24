"use client";

import "@/app/team/library.css";
import { useState } from "react";
import { can } from "@/lib/team/policy";
import { MacroList } from "../library/MacroList";
import { TemplateList } from "../library/TemplateList";
import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

const LISTS = {
  macros: "Macros",
  templates: "Templates",
} as const;
type List = keyof typeof LISTS;

export default function LibrarySection({ team }: SectionProps) {
  const [list, setList] = useState<List>(() =>
    window.location.hash === "#templates" ? "templates" : "macros",
  );
  const canWrite = can(team.me.role, "library.write", team.settings);
  const who = canWrite ? "Everyone in the team except guests can change it." : "Members can change it; you can use it.";
  return (
    <>
      <SectionHead
        title="Library"
        intro={
          list === "macros"
            ? `Shared notation. Every macro here works in every room of ${team.name}. ${who}`
            : `Starting points for new rooms of ${team.name}. ${who}`
        }
      />
      <div className="vt-lib-switch" role="group" aria-label="Show">
        {(Object.keys(LISTS) as List[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={list === id}
            onClick={() => {
              setList(id);
              window.history.replaceState(null, "", `#${id}`);
            }}
          >
            {LISTS[id]}
          </button>
        ))}
      </div>
      {list === "macros" ? (
        <MacroList teamId={team.id} canWrite={canWrite} />
      ) : (
        <TemplateList
          teamId={team.id}
          canWrite={canWrite}
          canStart={can(team.me.role, "room.add", team.settings)}
        />
      )}
    </>
  );
}
