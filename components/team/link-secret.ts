"use client";

import { useEffect, useState } from "react";
import { TEAM_ID_PATTERN } from "@/lib/team/contract";

/** The team and one-time secret an invite or sign-in link carries after its #. */
export type LinkSecret = { teamId: string; token: string };

export function secretUrl(page: "join" | "sign-in", { teamId, token }: LinkSecret): string {
  return `${window.location.origin}/${page}#${new URLSearchParams({ t: teamId, k: token })}`;
}

/**
 * Reads the secret and takes it out of the address, so it is not left in the
 * history or copied by accident. Undefined until read, null if there is none.
 */
export function useLinkSecret(): LinkSecret | null | undefined {
  const [secret, setSecret] = useState<LinkSecret | null>();
  useEffect(() => {
    const read = () => {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const teamId = hash.get("t") ?? "";
      const token = hash.get("k") ?? "";
      if (window.location.hash) {
        window.history.replaceState(window.history.state, "", window.location.pathname);
      }
      if (TEAM_ID_PATTERN.test(teamId) && token) setSecret({ teamId, token });
      else setSecret((known) => known ?? null);
    };
    read();
    // A second link pasted into the same tab changes only the part after #.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return secret;
}
