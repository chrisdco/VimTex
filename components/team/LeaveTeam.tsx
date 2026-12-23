"use client";

import { useRouter } from "next/navigation";
import { forgetTeam, teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import { ConfirmButton, ErrorLine, useAction } from "./ui";

export function LeaveTeam({ team }: { team: TeamInfo }) {
  const router = useRouter();
  const { error, run } = useAction();
  return (
    <>
      <ConfirmButton
        outlined
        question={`Leave ${team.name}? You are signed out everywhere, and need a new invite to come back.`}
        confirm="Leave the team"
        onConfirm={() =>
          void run(async () => {
            await teamFetch(team.id, `/members/${team.me.id}`, { method: "DELETE" });
            forgetTeam(team.id);
            router.push("/team");
          })
        }
      >
        Leave this team
      </ConfirmButton>
      <ErrorLine>{error}</ErrorLine>
    </>
  );
}
