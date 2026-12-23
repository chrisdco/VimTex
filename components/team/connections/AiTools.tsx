"use client";

import { useState } from "react";
import { teamFetch } from "@/lib/team/client";
import { teamPath, type TeamInfo } from "@/lib/team/contract";
import { Block, ErrorLine } from "../ui";
import { useAct } from "./act";

/** Turning the MCP server on, and what to paste into a client. */
export function AiTools({ team, reload }: { team: TeamInfo; reload: () => void }) {
  const { busy, error, act } = useAct();
  const on = team.settings.mcp;
  const [copied, setCopied] = useState(false);
  const config = JSON.stringify(
    {
      mcpServers: {
        vimtex: {
          type: "http",
          url: `${window.location.origin}${teamPath(team.id, "/mcp")}`,
          headers: { Authorization: "Bearer YOUR_TOKEN" },
        },
      },
    },
    null,
    2,
  );
  return (
    <Block
      title="AI tools"
      intro="An AI tool that supports MCP can list this team's rooms, read notes and see recent activity. It can't change anything. What it reads goes to the company that runs the tool, so decide this as a team."
    >
      <ErrorLine>{error}</ErrorLine>
      <label className="vt-conn-switch">
        <input
          type="checkbox"
          checked={on}
          disabled={busy}
          onChange={() =>
            void act(async () => {
              await teamFetch(team.id, "", { method: "PATCH", body: { settings: { mcp: !on } } });
              reload();
            })
          }
        />
        Let AI tools read with a token
      </label>
      {on ? (
        <div className="vt-conn-config">
          <p>
            Make a token above with <em>List rooms</em> and <em>Read notes</em>. Then add this to your
            tool&apos;s MCP settings, with the token in place of YOUR_TOKEN. Some tools ask for the
            address and the header in a form instead.
          </p>
          <pre tabIndex={0} aria-label="MCP settings">
            {config}
          </pre>
          <button
            type="button"
            className="vt-team-btn"
            onClick={() =>
              void navigator.clipboard.writeText(config).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            {copied ? "Copied" : "Copy settings"}
          </button>
        </div>
      ) : null}
    </Block>
  );
}
