"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  CodeXml,
  Eye,
  Link2,
  type LucideIcon,
  Settings2,
  Sigma,
  SquarePen,
  Users,
} from "lucide-react";
import { DockItem } from "@/components/beui/motion/dock";
import { MorphingModal } from "@/components/beui/motion/morphing-modal";
import { EmbedPanel } from "@/components/connect/EmbedPanel";
import { RoomSettingsPanel } from "@/components/RoomSettingsDialog";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import {
  hasTeams,
  MoveToTeamPanel,
  TeamSharePanel,
} from "@/components/team/RoomTeamPanel";
import {
  buildRoomUrl,
  ensureRoomCapabilities,
  resolveEditSecret,
} from "@/lib/room-auth";
import { writeRoomToLocation } from "@/lib/collab";
import type { RoomMetaPublic } from "@/lib/room-meta";
import { noteMacrosOffer, writeTeamMacros } from "@/lib/team/note-macros";
import { notify } from "@/lib/toasts";
import { subscribeOpenShare } from "@/lib/ui-events";

type ShareView = "options" | "link" | "embed" | "settings" | "move" | null;

type EnhancedShareRoomProps = {
  roomId: string;
  /** The team the room is opened through, if any. */
  teamId?: string | null;
  note: string;
  disabled?: boolean;
  onEditSecret?: (edit: string) => void;
  onSavedSettings?: (meta: RoomMetaPublic) => void;
};

/**
 * Studio Enhanced Share — bottom Morphing Modal (beUI) from the dock.
 * Forge / Basic keep classic `ShareRoom` in the topbar.
 */
export function EnhancedShareRoom({
  roomId,
  teamId = null,
  note,
  disabled = false,
  onEditSecret,
  onSavedSettings,
}: EnhancedShareRoomProps) {
  const [copied, setCopied] = useState<"edit" | "view" | null>(null);
  const [view, setView] = useState<ShareView>(null);
  const [linkKind, setLinkKind] = useState<"edit" | "view">("edit");
  const [linkHref, setLinkHref] = useState<string | null>(null);
  const [embedToken, setEmbedToken] = useState<string | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = useCallback(() => setView(null), []);
  useEffect(() => subscribeOpenShare(() => setView("options")), []);

  const copyHref = async (href: string, kind: "edit" | "view") => {
    try {
      await navigator.clipboard.writeText(href);
      setCopied(kind);
      setFallbackUrl(null);
      notify.success(
        kind === "view" ? "View-only link copied" : "Edit link copied",
      );
      window.setTimeout(() => setCopied(null), 1500);
      return true;
    } catch {
      setFallbackUrl(href);
      setCopied(null);
      try {
        window.prompt("Copy this room link:", href);
      } catch {
        // ignore
      }
      return false;
    }
  };

  const ensureEdit = async (includeViewToken: boolean) => {
    const caps = await ensureRoomCapabilities(roomId, {
      edit: resolveEditSecret(roomId),
      includeViewToken,
    });
    onEditSecret?.(caps.edit);
    writeRoomToLocation(roomId, { editSecret: caps.edit, clearViewToken: true });
    return caps;
  };

  const openEditLink = async () => {
    setBusy(true);
    try {
      const caps = await ensureEdit(false);
      const href = buildRoomUrl(roomId, { editSecret: caps.edit });
      setLinkKind("edit");
      setLinkHref(href);
      setView("link");
      await copyHref(href, "edit");
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Could not mint link";
      notify.error(detail);
    } finally {
      setBusy(false);
    }
  };

  const openViewLink = async () => {
    setBusy(true);
    try {
      const caps = await ensureEdit(true);
      const viewToken = caps.viewToken;
      if (!viewToken) throw new Error("View token missing");
      const href = buildRoomUrl(roomId, { viewToken });
      setLinkKind("view");
      setLinkHref(href);
      setView("link");
      await copyHref(href, "view");
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Could not mint link";
      notify.error(detail);
    } finally {
      setBusy(false);
    }
  };

  const openEmbed = async () => {
    setBusy(true);
    try {
      const { viewToken } = await ensureEdit(true);
      if (!viewToken) throw new Error("View token missing");
      setEmbedToken(viewToken);
      setView("embed");
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : "Could not make the embed code",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative inline-flex">
      <DockItem
        active={view != null || copied != null}
        disabled={disabled || busy}
        aria-label={copied ? "Link copied" : "Share room"}
        aria-expanded={view != null}
        tooltip={
          copied ? "Link copied" : view != null ? "Close share" : "Share room"
        }
        onClick={() => setView((v) => (v != null ? null : "options"))}
      >
        {copied ? (
          <Check className="size-4" aria-hidden strokeWidth={1.75} />
        ) : (
          <Link2 className="size-4" aria-hidden strokeWidth={1.75} />
        )}
      </DockItem>

      <MorphingModal
        viewId={view}
        onClose={close}
        placement="bottom"
        ariaLabel={view === "settings" ? "Room settings" : "Share room"}
      >
        {view === "options" && teamId ? (
          <TeamSharePanel roomId={roomId} teamId={teamId} onClose={close} />
        ) : view === "move" ? (
          <MoveToTeamPanel
            roomId={roomId}
            note={note}
            onBack={() => setView("options")}
            onClose={close}
          />
        ) : view === "options" ? (
          <ShareOptions
            busy={busy}
            onClose={close}
            onCopyEdit={() => void openEditLink()}
            onCopyView={() => void openViewLink()}
            onEmbed={() => void openEmbed()}
            onOpenSettings={() => setView("settings")}
            onMove={hasTeams() ? () => setView("move") : undefined}
          />
        ) : view === "link" && linkHref ? (
          <ShareLinkReady
            kind={linkKind}
            href={linkHref}
            onBack={() => setView("options")}
            onDone={close}
            onCopyAgain={() => void copyHref(linkHref, linkKind)}
          />
        ) : view === "embed" && embedToken ? (
          <div>
            <ShareHeader title="Embed this note" onClose={close} />
            <EmbedPanel
              roomId={roomId}
              viewToken={embedToken}
              onBack={() => setView("options")}
            />
          </div>
        ) : view === "settings" ? (
          <RoomSettingsPanel
            roomId={roomId}
            active={view === "settings"}
            onClose={close}
            onBack={() => setView("options")}
            onSaved={onSavedSettings}
          />
        ) : null}
      </MorphingModal>

      {fallbackUrl ? (
        <input
          readOnly
          value={fallbackUrl}
          aria-label="Room URL"
          className="sr-only"
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : null}
    </div>
  );
}

function ShareOptions({
  busy,
  onClose,
  onCopyEdit,
  onCopyView,
  onEmbed,
  onOpenSettings,
  onMove,
}: {
  busy: boolean;
  onClose: () => void;
  onCopyEdit: () => void;
  onCopyView: () => void;
  onEmbed: () => void;
  onOpenSettings: () => void;
  /** Only when this browser knows a team. */
  onMove?: () => void;
}) {
  const macros = noteMacrosOffer(useWorkspace()?.getText() ?? "");
  return (
    <div>
      <ShareHeader title="Share room" onClose={onClose} />
      <div className="flex flex-col gap-2">
        <ShareRow
          icon={SquarePen}
          label="Copy edit link"
          autoFocus
          disabled={busy}
          onClick={onCopyEdit}
        />
        <ShareRow
          icon={Eye}
          label="Copy view-only link"
          disabled={busy}
          onClick={onCopyView}
        />
        <ShareRow
          icon={CodeXml}
          label="Embed on a page…"
          disabled={busy}
          onClick={onEmbed}
        />
        {onMove ? (
          <ShareRow
            icon={Users}
            label="Move to a team…"
            disabled={busy}
            onClick={onMove}
          />
        ) : null}
        <ShareRow
          icon={Settings2}
          label="Room settings…"
          disabled={busy}
          onClick={onOpenSettings}
        />
        {macros ? (
          <>
            <ShareRow
              icon={Sigma}
              label={macros}
              onClick={() => {
                writeTeamMacros();
                onClose();
              }}
            />
            <p className="px-4 text-xs leading-relaxed text-mute">
              People who open a link don&rsquo;t have the team&rsquo;s macros. This puts the
              definitions at the end of the note, as comments.
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}

function ShareLinkReady({
  kind,
  href,
  onBack,
  onDone,
  onCopyAgain,
}: {
  kind: "edit" | "view";
  href: string;
  onBack: () => void;
  onDone: () => void;
  onCopyAgain: () => void;
}) {
  return (
    <div>
      <ShareHeader
        title={kind === "view" ? "View-only link" : "Edit link"}
        onClose={onDone}
      />
      <p className="mb-3 text-sm leading-relaxed text-mute">
        {kind === "view"
          ? "Anyone with this link can view the note."
          : "Anyone with this link can edit the note."}
      </p>
      <input
        readOnly
        value={href}
        aria-label={kind === "view" ? "View-only room URL" : "Edit room URL"}
        className="mb-4 w-full truncate rounded-2xl border border-ink/[0.08] bg-ink/[0.04] px-3.5 py-2.5 font-mono text-xs text-ink outline-none focus:border-ink/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="flex gap-2">
        <button
          type="button"
          className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-ink/[0.06] text-sm font-medium text-ink hover:bg-ink/[0.1]"
          onClick={onBack}
        >
          Back
        </button>
        <button
          type="button"
          className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-ink text-sm font-medium text-[color:var(--on-primary)]"
          onClick={onCopyAgain}
        >
          Copy again
        </button>
      </div>
    </div>
  );
}

function ShareHeader({
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="text-base font-semibold tracking-tight text-ink">{title}</h2>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-mute hover:bg-ink/[0.06]"
      >
        ×
      </button>
    </div>
  );
}

function ShareRow({
  icon: Icon,
  label,
  disabled,
  autoFocus,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  /** Initial focus when the share sheet opens (read by useDialogFocus). */
  autoFocus?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      data-autofocus={autoFocus || undefined}
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-2xl bg-ink/[0.045] px-4 py-3 text-left text-sm font-medium text-ink transition-colors hover:bg-ink/[0.08] disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-ink/[0.06] text-ink">
        <Icon className="size-4" strokeWidth={1.75} aria-hidden />
      </span>
      {label}
    </button>
  );
}
