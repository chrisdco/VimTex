"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchRoomMeta,
  loadRoomAuthToken,
  unlockRoom,
  type RoomMetaPublic,
} from "@/lib/room-meta";
import { updateRoomEntry } from "@/lib/room-library-storage";
import { listRoomSnapshots, SnapshotRequestError } from "@/lib/room-snapshots";
import { teamFetch } from "@/lib/team/client";
import type { RoomPass } from "@/lib/team/contract";
import { passProblem, setRoomPass, TeamRoomPass } from "@/lib/team/room-pass";

/** Why a team room did not open. "link": it was opened by link, not by a member. */
export type TeamRefusal = "signed-out" | "no-access" | "link";

export type RoomGateState = {
  /** How a room opened through a team is entered; null for a room opened by link. */
  pass: TeamRoomPass | null;
  /** Set when the room belongs to a team that does not let this browser in. */
  refused: { teamId: string; reason: TeamRefusal } | null;
  /** Meta fetch finished (success or no room yet). */
  checked: boolean;
  meta: RoomMetaPublic | null;
  authToken: string | null;
  /** True when password required and we don't have a valid session token yet. */
  needsPassword: boolean;
  /**
   * True when guest ACL is on but URL has neither edit nor view capability.
   * Do not open the WS in this state (avoids reconnect loops).
   */
  needsShareLink: boolean;
  /** Meta fetch failed — do not treat as a blank new room. */
  unavailable: boolean;
  unavailableError: string | null;
  expired: boolean;
  unlockError: string | null;
  unlocking: boolean;
  unlock: (password: string) => Promise<void>;
  refreshMeta: () => Promise<void>;
  /** Call after settings save so gate state stays in sync. */
  applyMeta: (meta: RoomMetaPublic) => void;
};

type CapOpts = {
  editSecret?: string | null;
  viewToken?: string | null;
  /** Open the room as a member of this team instead of by link. */
  teamId?: string | null;
};

/** Asks with the link itself, because the room does not say what its links may do. */
async function linkStopped(roomId: string, caps: CapOpts): Promise<boolean> {
  return listRoomSnapshots(roomId, caps, { limit: 1 }).then(
    () => false,
    (err) => err instanceof SnapshotRequestError && err.status === 403,
  );
}

/**
 * Loads room meta and gates collab until password unlock / share-link capability.
 */
export function useRoomGate(
  roomId: string | null,
  enabled: boolean,
  caps: CapOpts = {},
): RoomGateState {
  const { editSecret = null, viewToken = null, teamId = null } = caps;
  const linksRef = useRef({ editSecret, viewToken });
  linksRef.current = { editSecret, viewToken };
  const roundRef = useRef(0);
  const [pass, setPass] = useState<TeamRoomPass | null>(null);
  const [refused, setRefused] = useState<RoomGateState["refused"]>(null);
  const [checked, setChecked] = useState(false);
  const [meta, setMeta] = useState<RoomMetaPublic | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [unavailableError, setUnavailableError] = useState<string | null>(null);

  const refreshMeta = useCallback(async () => {
    // Rooms can be switched while an answer is on its way.
    const round = ++roundRef.current;
    const late = () => round !== roundRef.current;
    setPass(null);
    setRefused(null);
    if (!roomId || !enabled) {
      setMeta(null);
      setAuthToken(null);
      setChecked(!enabled || !roomId);
      return;
    }
    setChecked(false);
    setUnavailable(false);
    setUnavailableError(null);
    try {
      if (teamId) {
        const mine = new TeamRoomPass(teamId, roomId, () =>
          teamFetch<RoomPass>(teamId, `/rooms/${roomId}/pass`, { method: "POST" }),
        );
        setRoomPass(roomId, mine);
        try {
          await mine.get();
        } catch (err) {
          const problem = passProblem(err);
          if (problem === "unreachable") throw err;
          if (!late()) setRefused({ teamId, reason: problem });
          return;
        }
        if (late()) return;
        updateRoomEntry(roomId, { team: teamId });
        setPass(mine);
      } else {
        setRoomPass(roomId, null);
      }
      const next = await fetchRoomMeta(roomId);
      if (late()) return;
      const { editSecret: edit, viewToken: view } = linksRef.current;
      const byLink = Boolean(edit?.trim() || view?.trim());
      const unlocked = !next.requiresPassword || loadRoomAuthToken(roomId);
      if (next.teamId && !teamId && !next.expired && unlocked) {
        if (!byLink || (await linkStopped(roomId, linksRef.current))) {
          if (!late()) setRefused({ teamId: next.teamId, reason: "link" });
          return;
        }
        if (late()) return;
      }
      setMeta(next);
      if (next.expired) {
        setAuthToken(null);
      } else if (next.requiresPassword) {
        setAuthToken(loadRoomAuthToken(roomId));
      } else {
        setAuthToken(null);
      }
      setUnlockError(null);
    } catch (err) {
      if (late()) return;
      setMeta(null);
      setAuthToken(null);
      setUnavailable(true);
      setUnavailableError(
        err instanceof Error ? err.message : "Room service unavailable",
      );
    } finally {
      if (!late()) setChecked(true);
    }
  }, [roomId, enabled, teamId]);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  const unlock = useCallback(
    async (password: string) => {
      if (!roomId) return;
      setUnlocking(true);
      setUnlockError(null);
      try {
        const token = await unlockRoom(roomId, password);
        setAuthToken(token);
        setMeta((prev) =>
          prev
            ? { ...prev, requiresPassword: true, expired: false }
            : {
                roomId,
                requiresPassword: true,
                hasEditAcl: false,
                expiresAt: null,
                expired: false,
              },
        );
      } catch (err) {
        setUnlockError(err instanceof Error ? err.message : "Unlock failed");
      } finally {
        setUnlocking(false);
      }
    },
    [roomId],
  );

  const applyMeta = useCallback(
    (next: RoomMetaPublic) => {
      setMeta(next);
      if (next.requiresPassword && roomId) {
        setAuthToken(loadRoomAuthToken(roomId));
      } else {
        setAuthToken(null);
      }
    },
    [roomId],
  );

  const expired = Boolean(meta?.expired);
  const needsPassword = Boolean(
    !teamId && checked && meta?.requiresPassword && !authToken && !expired,
  );
  const needsShareLink = Boolean(
    !teamId &&
      checked &&
      meta?.hasEditAcl &&
      !editSecret?.trim() &&
      !viewToken?.trim() &&
      !expired,
  );

  return {
    pass,
    refused,
    checked,
    meta,
    authToken,
    needsPassword,
    needsShareLink,
    expired,
    unavailable,
    unavailableError,
    unlockError,
    unlocking,
    unlock,
    refreshMeta,
    applyMeta,
  };
}
