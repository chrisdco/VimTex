"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchRoomMeta,
  RoomServiceDownError,
  loadRoomAuthToken,
  unlockRoom,
  type RoomMetaPublic,
} from "@/lib/room-meta";
import { updateRoomEntry } from "@/lib/room-library-storage";
import { listRoomSnapshots, SnapshotRequestError } from "@/lib/room-snapshots";
import { ROOM_REQUEST_TIMEOUT_MS } from "@/lib/room-request";
import { knowsTeam, teamFetch } from "@/lib/team/client";
import type { RoomPass } from "@/lib/team/contract";
import { passProblem, setRoomPass, TeamRoomPass } from "@/lib/team/room-pass";
import { clearUnsent } from "@/lib/unsent-edits";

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
  /**
   * Nobody has made this room. The Worker refuses connections to it, so an
   * editor here would never connect.
   */
  noSuchRoom: boolean;
  /** Meta fetch failed — do not treat as a blank new room. */
  unavailable: boolean;
  /** Null when the room service itself is not answering. */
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
  // Which room was checked, and through which team, not just whether one was:
  // with a plain flag the editor connected for a moment to a room whose check
  // had not started.
  const [checkedDoor, setCheckedDoor] = useState<string | null>(null);
  const door = `${teamId ?? ""}/${roomId}`;
  const checked = !enabled || !roomId || checkedDoor === door;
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
      setCheckedDoor(null);
      return;
    }
    setCheckedDoor(null);
    const refuse = (team: string, reason: TeamRefusal) => {
      if (late()) return;
      // Access is gone, so what this browser kept of the note goes too. Someone
      // who is only signed out gets their text back after signing in, and a
      // member whose old link stopped when the room moved can still open it.
      if (reason === "no-access" || (reason === "link" && !knowsTeam(team))) clearUnsent(roomId);
      setMeta(null);
      setAuthToken(null);
      setUnavailable(false);
      setUnavailableError(null);
      setRefused({ teamId: team, reason });
    };
    try {
      if (teamId) {
        const mine = new TeamRoomPass(teamId, roomId, () =>
          teamFetch<RoomPass>(teamId, `/rooms/${roomId}/pass`, {
            method: "POST",
            signal: AbortSignal.timeout(ROOM_REQUEST_TIMEOUT_MS),
          }),
        );
        setRoomPass(roomId, mine);
        try {
          await mine.get();
        } catch (err) {
          const problem = passProblem(err);
          if (problem === "unreachable") throw new RoomServiceDownError("No pass");
          refuse(teamId, problem);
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
          refuse(next.teamId, "link");
          return;
        }
        if (late()) return;
      }
      // Only now: a retry that fails again must not flash an empty editor.
      setUnavailable(false);
      setUnavailableError(null);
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
        err instanceof RoomServiceDownError || !(err instanceof Error)
          ? null
          : err.message,
      );
    } finally {
      if (!late()) setCheckedDoor(door);
    }
  }, [roomId, enabled, teamId, door]);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  const unlock = useCallback(
    async (password: string) => {
      if (!roomId) return;
      const round = roundRef.current;
      setUnlocking(true);
      setUnlockError(null);
      try {
        const token = await unlockRoom(roomId, password);
        // The person may have gone to another room meanwhile.
        if (round !== roundRef.current) return;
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
        if (round !== roundRef.current) return;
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

  // The Worker refuses unclaimed rooms. The Node server opens them, or says it does not.
  const noSuchRoom = Boolean(
    checked &&
      meta &&
      !teamId &&
      !meta.teamId &&
      (process.env.NEXT_PUBLIC_COLLAB_WS_URL || meta.noSuchRoom) &&
      !meta.hasEditAcl &&
      !meta.expired,
  );

  return {
    pass,
    refused,
    checked,
    meta,
    authToken,
    needsPassword,
    needsShareLink,
    noSuchRoom,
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
