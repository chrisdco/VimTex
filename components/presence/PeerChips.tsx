"use client";

import { useLiveSession } from "@/components/live/use-live-session";
import { Avatar } from "@/components/presence/Avatar";
import type { PeerInfo } from "@/lib/types";

type PeerChipsProps = {
  peers: PeerInfo[];
  selfClientId?: number | null;
  /** Max visible chips before collapsing into "+N". */
  max?: number;
  size?: number;
  className?: string;
};

/**
 * Row of name chips (avatar + name) for everyone else in the room. Names
 * collapse to avatars on small screens via CSS; overflow becomes "+N".
 */
export function PeerChips({
  peers,
  selfClientId,
  max = 3,
  size = 18,
  className,
}: PeerChipsProps) {
  const { session, live } = useLiveSession();
  const others =
    selfClientId == null
      ? peers
      : peers.filter((peer) => peer.clientId !== selfClientId);
  if (others.length === 0) return null;

  const visible = others.slice(0, max);
  const overflow = others.length - visible.length;

  return (
    <div
      className={`vt-peers ${className ?? ""}`}
      role="list"
      aria-label="People in this room"
    >
      {visible.map((peer) => {
        const face = (
          <>
            <Avatar
              name={peer.name}
              color={peer.color}
              avatarUrl={peer.avatarUrl}
              size={size}
            />
            <span className="vt-peers__name">{peer.name}</span>
            {peer.guest ? <small className="vt-peers__guest">Guest</small> : null}
          </>
        );
        const followed = live.following?.id === peer.clientId;
        return (
          <span key={peer.clientId} role="listitem">
            {session ? (
              <button
                type="button"
                className="vt-peers__chip vt-peers__chip--button"
                aria-pressed={followed}
                aria-label={`Follow ${peer.name}${peer.guest ? ", guest" : ""}`}
                title={
                  followed
                    ? `Stop following ${peer.name}`
                    : `Follow ${peer.name}`
                }
                onClick={() =>
                  followed
                    ? session.stopFollowing()
                    : session.follow(peer.clientId)
                }
              >
                {face}
              </button>
            ) : (
              <span className="vt-peers__chip" title={peer.name}>
                {face}
              </span>
            )}
          </span>
        );
      })}
      {overflow > 0 ? (
        <span
          className="vt-peers__more"
          title={`${others.length} people in this room`}
        >
          +{overflow}
        </span>
      ) : null}
    </div>
  );
}
