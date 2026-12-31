import { SketchStore, setSketchStore } from "./sketch-store";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { getCollabWsBase } from "@/lib/collab";
import { cleanAwarenessUser } from "@/lib/awareness-user";
import { ROOM_HEADERS } from "@/lib/collab-contract";
import { embedRetryDelay } from "@/lib/embed-retry";
import { AI_EDIT_ORIGIN, NoteTracker } from "@/lib/ai-live-edit";
import { applyTextDiff } from "@/lib/merge-text-edit";
import { clearUnsent, loadUnsent, saveUnsent } from "@/lib/unsent-edits";
import { whyReaderRefused } from "@/lib/readers-full";
import { fetchRoomMeta } from "@/lib/room-meta";
import { isRoomChatMessage, type RoomChatMessage } from "@/lib/room-chat";
import { knowsTeam, savedTeams } from "@/lib/team/client";
import { PASS_HEADER, PASS_PARAM } from "@/lib/team/contract";
import { passProblem, type TeamRoomPass } from "@/lib/team/room-pass";
import type { CollabStatus, CollabUser, PeerInfo } from "@/lib/types";

export type WorkspaceCallbacks = {
  onTextChange: (text: string) => void;
  onCollabStatus: (status: CollabStatus) => void;
  onPeersChange: (peers: PeerInfo[]) => void;
};

const IMPORT_ORIGIN = "file-import";

/** How long a peer's typing flag stays live after their last heartbeat. */
export const TYPING_TIMEOUT_MS = 4000;
/** Coalesce awareness churn (every cursor move) into slower peer emissions. */
const PEERS_EMIT_DEBOUNCE_MS = 120;
/**
 * A hidden tab lets go of the room after this long and rejoins when shown.
 * An open socket keeps the room server awake, which is what free hosting
 * meters, so a forgotten tab should not hold it all night.
 */
export const HIDDEN_DISCONNECT_MS = 5 * 60 * 1000;

/**
 * Longest wait between tries. The library's own 2.5 s would have one forgotten
 * tab use a third of a day's free requests while the server refuses it.
 */
const MAX_RETRY_MS = 20_000;
/** Typing is copied to this browser at most this often while the room is away. */
const UNSENT_SAVE_MS = 400;
/**
 * A dead connection can look alive for 30 s, so edits this recent may not have
 * arrived when it is finally given up.
 */
const MAYBE_UNSENT_MS = 35_000;
/** The room server writes to disk within 10 s of getting an edit. */
const UNSENT_KEEP_MS = 15_000;

export type WorkspaceControllerOptions = {
  roomId: string;
  user: CollabUser;
  /** When true, connect WebSocket and sync with peers. Default true. */
  collaborationEnabled?: boolean;
  /**
   * When set, join as view-only: WS sends `view` param and local mutations
   * are blocked in the controller (server also refuses Yjs writes).
   */
  viewToken?: string | null;
  /**
   * Session auth token for password-protected rooms (`auth` WS query param).
   */
  authToken?: string | null;
  /**
   * Opaque guest edit capability (`edit` WS query param). Required once the
   * room has been upgraded to ACL (editSecret in room meta).
   */
  editSecret?: string | null;
  /** For a room opened through a team. Used instead of the three above. */
  pass?: TeamRoomPass | null;
  /** The member may now edit where they could only read, or the reverse. */
  onAccessChange?: () => void;
  /** The room wants its password again: it was changed, or the unlock ran out. */
  onLocked?: () => void;
  /** Local autosave seed when the buffer is empty (solo or pre-sync). */
  localSeed?: string | null;
  /** Seed inserted after first collab sync if the room is empty. */
  emptyRoomSeed?: string | null;
};

/** Close code the room server sends when a note is over its size limit. */
const CLOSE_TOO_LARGE = 1009;
/** Close code for a room whose time ran out. Its text is gone from the server. */
const CLOSE_EXPIRED = 4003;
/** Close code for a room that got a new password. */
const CLOSE_PASSWORD = 4004;
/** For whoever set the new password: saving it brings a new unlock, and a new join. */
const NEW_UNLOCK_MS = 1_000;
/** Close code for a room whose team, links or members changed. */
const CLOSE_ACCESS_CHANGED = 4001;
/**
 * The room says goodbye itself when access changes, so the connection was
 * working: only edits typed as it did so may have been turned away.
 */
const MAYBE_REFUSED_MS = 2_000;
/** A refused edit link is looked into at most this often. */
const LINK_CHECK_MS = 60_000;

/**
 * Why this tab stopped joining. "read-only": the member may still read, but
 * this tab holds changes that can no longer be sent. "link": the link stopped.
 * "expired": the room is gone, and this tab may hold the last copy of the note.
 */
export type JoinRefusal = "signed-out" | "no-access" | "read-only" | "link" | "expired";

function setAwarenessUser(
  provider: WebsocketProvider,
  user: CollabUser,
  guest = false,
): void {
  provider.awareness.setLocalStateField("user", {
    name: user.name,
    color: user.color,
    colorLight: user.colorLight,
    avatarUrl: user.avatarUrl ?? null,
    ...(guest ? { guest } : {}),
  });
}

function readAwarenessUser(state: unknown): (CollabUser & { guest: boolean }) | null {
  const s = state as { user?: Partial<CollabUser> & { guest?: unknown } } | undefined;
  const u = s?.user;
  if (!u || typeof u.name !== "string" || !u.name.trim()) return null;
  return {
    name: u.name.trim(),
    color: typeof u.color === "string" ? u.color : "var(--primary)",
    colorLight:
      typeof u.colorLight === "string" ? u.colorLight : "var(--primary)",
    avatarUrl: typeof u.avatarUrl === "string" ? u.avatarUrl : null,
    guest: u.guest === true,
  };
}

function readTypingAt(state: unknown): number | null {
  const s = state as { typing?: unknown } | undefined;
  return typeof s?.typing === "number" ? (s.typing as number) : null;
}

/**
 * Owns the Yjs document buffer and room connection for one room:
 * the Y.Doc, the "codemirror" text, the "chat" array, the websocket
 * provider, awareness, and undo manager.
 *
 * Framework-agnostic (no React) so it is unit-testable and reusable from
 * any consumer (editor, chat, AI, presence). Attach callbacks via
 * `setCallbacks`; mutate the buffer via `transact`/`replaceAll`.
 */
export class WorkspaceController {
  readonly roomId: string;
  readonly ydoc: Y.Doc;
  readonly ytext: Y.Text;
  readonly ychat: Y.Array<RoomChatMessage>;
  private readonly sketches: SketchStore;
  readonly provider: WebsocketProvider;
  readonly undoManager: Y.UndoManager;
  readonly collaborationEnabled: boolean;
  /** True when this client joined with a view-only link or pass. */
  readonly readOnly: boolean;

  /** The server refused the note for its size; retrying would only repeat it. */
  tooLargeToSync = false;

  /** Every reader place is taken. Kept until a join works, so the message stays put. */
  readersFull = false;
  /** Set when joining has stopped for good; the text stays in this tab. */
  refused: JoinRefusal | null = null;
  readonly pass: TeamRoomPass | null;
  private user: CollabUser;
  private readonly onAccessChange: () => void;
  private readonly onLocked: () => void;
  /** Counts joins with a pass, so a late answer for an earlier one is dropped. */
  private joins = 0;
  private failedJoins = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** What the link gave, as the room API takes it. Empty when there is a pass. */
  private readonly linkHeaders: Record<string, string>;
  private linkCheckedAt = 0;
  /** False once access ended: a removed person's browser keeps no copy. */
  private mayKeepCopy = true;
  private fullTimer: ReturnType<typeof setTimeout> | null = null;
  private fullChecks = 0;
  private checkingFull = false;
  private destroyed = false;

  private callbacks: WorkspaceCallbacks = {
    onTextChange: () => {},
    onCollabStatus: () => {},
    onPeersChange: () => {},
  };
  private callbacksAttached = false;
  private collabStatus: CollabStatus;
  private peerCount = 1;
  private localSeed: string | null;
  private emptyRoomSeed: string | null;
  private seeded = false;
  private peers: PeerInfo[] = [];
  private peersDirty = false;
  private peersTimer: ReturnType<typeof setTimeout> | null = null;
  private typingTimer: ReturnType<typeof setTimeout> | null = null;
  private typingRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  private pausedWhileHidden = false;
  private readonly onVisibility = () => {
    if (document.visibilityState === "hidden") {
      // Phones may drop a hidden tab without another word.
      this.keepUnsent();
      if (this.hiddenTimer) return;
      this.hiddenTimer = setTimeout(() => {
        this.hiddenTimer = null;
        this.pausedWhileHidden = true;
        if (this.fullTimer) clearTimeout(this.fullTimer);
        this.disconnect();
      }, HIDDEN_DISCONNECT_MS);
      return;
    }
    if (this.hiddenTimer) {
      clearTimeout(this.hiddenTimer);
      this.hiddenTimer = null;
    }
    if (this.pausedWhileHidden) {
      this.pausedWhileHidden = false;
      if (!this.refused) this.connect();
    }
  };
  /** Local edits made while not in sync; only this tab has them. */
  private unsynced = false;
  private lastLocalEditAt = 0;
  private unsentTimer: ReturnType<typeof setTimeout> | null = null;
  private clearUnsentTimer: ReturnType<typeof setTimeout> | null = null;
  /** This browser refused the copy, so closing the tab would lose the text. */
  unsentSaveFailed = false;
  /** Text from an earlier visit was put back and has not been sent yet. */
  restoredUnsent = false;
  /** This browser holds a copy, so it has to be cleared once sent. */
  private hasCopy = false;
  private readonly onDocUpdate = (
    _update: Uint8Array,
    _origin: unknown,
    _doc: Y.Doc,
    transaction: Y.Transaction,
  ) => {
    if (!transaction.local) return;
    this.lastLocalEditAt = Date.now();
    if (this.provider.synced) return;
    this.unsynced = true;
    this.unsentTimer ??= setTimeout(this.keepUnsent, UNSENT_SAVE_MS);
  };
  /**
   * A lost network can go unnoticed for half a minute, and typing then goes
   * nowhere. The server echoes the caret after each edit, so silence since the
   * last edit means it may not have arrived.
   */
  private unanswered(): boolean {
    return this.lastLocalEditAt > 0 && this.provider.wsLastMessageReceived <= this.lastLocalEditAt;
  }
  private clearCopyLater(): void {
    if (this.clearUnsentTimer) clearTimeout(this.clearUnsentTimer);
    this.clearUnsentTimer = setTimeout(() => {
      this.clearUnsentTimer = null;
      if (this.unsynced || this.unanswered()) return;
      this.hasCopy = false;
      clearUnsent(this.roomId);
    }, UNSENT_KEEP_MS);
  }
  /** Copy edits the server doesn't have to this browser. */
  private readonly keepUnsent = () => {
    if (this.unsentTimer) clearTimeout(this.unsentTimer);
    this.unsentTimer = null;
    if (this.readOnly || !this.mayKeepCopy) return;
    if (!this.unsynced) {
      if (this.unanswered() && saveUnsent(this.roomId, this.ydoc, true)) {
        this.hasCopy = true;
        this.clearCopyLater();
      }
      return;
    }
    const failed = !saveUnsent(this.roomId, this.ydoc);
    if (!failed) this.hasCopy = true;
    if (failed === this.unsentSaveFailed) return;
    this.unsentSaveFailed = failed;
    this.notifyConnection();
  };
  private readonly onSync = (synced: boolean) => {
    if (!synced) return;
    this.mayKeepCopy = true;
    if (this.unsentTimer) clearTimeout(this.unsentTimer);
    this.unsentTimer = null;
    if (this.hasCopy) {
      // Sent, but the server may not have written it down yet.
      saveUnsent(this.roomId, this.ydoc, true);
      this.clearCopyLater();
    }
    this.unsentSaveFailed = false;
    this.restoredUnsent = false;
    this.unsynced = false;
    this.readersFull = false;
    this.fullChecks = 0;
    this.failedJoins = 0;
  };
  /** Closing or reloading the tab now would lose text, so let the browser ask. */
  private readonly onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (this.unsynced) event.preventDefault();
  };
  private readonly onConnectionClose = (event: CloseEvent | null) => {
    if (event?.code === CLOSE_TOO_LARGE) {
      this.tooLargeToSync = true;
      this.unsynced = true;
      this.keepUnsent();
      return;
    }
    // Leaving the room on purpose sends what is left before it closes.
    if (this.destroyed) return;
    if (event?.code === CLOSE_EXPIRED) this.keepWholeNote();
    // These are worth asking about now, however recent the last question.
    if (event?.code === CLOSE_EXPIRED || event?.code === CLOSE_PASSWORD) this.linkCheckedAt = 0;
    const accessChanged = event?.code === CLOSE_ACCESS_CHANGED;
    if (accessChanged && !this.pass) {
      // Which team is only known on the next visit, which then decides again.
      const keepCopy = savedTeams().length > 0;
      if (keepCopy && Date.now() - this.lastLocalEditAt < MAYBE_REFUSED_MS) this.unsynced = true;
      this.refuse("link", { closing: true, keepCopy });
      return;
    }
    const maybeUnsent = accessChanged ? MAYBE_REFUSED_MS : MAYBE_UNSENT_MS;
    if (Date.now() - this.lastLocalEditAt < maybeUnsent) {
      this.unsynced = true;
      this.keepUnsent();
    }
    // Already off when this tab let go by itself.
    if (!this.provider.shouldConnect) return;
    if (event && this.collabStatus === "connecting") {
      // y-websocket only reports losing a connection it had. A first try that
      // fails must be shown too, or people write to a room that isn't there.
      this.setStatus("disconnected");
    }
    if (this.pass) {
      // The next try needs a new pass, so it can't be left to the provider.
      this.provider.shouldConnect = false;
      this.joinLater();
    }
    if (!this.provider.synced) void this.checkRefused();
  };
  /** The server has dropped the note, so all of it counts as unsent, not just the last edits. */
  private keepWholeNote(): void {
    if (this.readOnly || this.ytext.length === 0) return;
    this.unsynced = true;
    this.keepUnsent();
  }
  /** The network is back, so don't sit out the rest of a long wait. */
  private readonly onOnline = () => {
    if (this.provider.wsconnected) return;
    // A team room waits for its next pass with the provider switched off.
    const waiting = this.pass
      ? !this.refused && !this.pausedWhileHidden && !this.readersFull && !this.tooLargeToSync
      : this.provider.shouldConnect;
    if (waiting) this.reconnect();
  };
  private readonly textObserve: () => void;
  private readonly onStatus: (event: { status: string }) => void;
  private readonly onAwarenessChange: () => void;
  private readonly maybeSeed: (synced: boolean) => void;

  constructor(options: WorkspaceControllerOptions) {
    const {
      roomId,
      user,
      collaborationEnabled = true,
      viewToken = null,
      authToken = null,
      editSecret = null,
      pass = null,
      onAccessChange = () => {},
      onLocked = () => {},
    } = options;
    this.roomId = roomId;
    this.collaborationEnabled = collaborationEnabled;
    this.pass = pass;
    this.onAccessChange = onAccessChange;
    this.onLocked = onLocked;
    this.readOnly = pass ? pass.access === "view" : Boolean(viewToken?.trim());
    this.localSeed = options.localSeed?.trim() ?? null;
    this.emptyRoomSeed = options.emptyRoomSeed?.trim() ?? null;

    this.ydoc = new Y.Doc();
    this.ytext = this.ydoc.getText("codemirror");
    this.ychat = this.ydoc.getArray<RoomChatMessage>("chat");
    this.sketches = new SketchStore(this.ydoc, this.ytext, this.readOnly);
    setSketchStore(this.sketches);

    const wsBase = getCollabWsBase();
    const params: Record<string, string> = {};
    const trimmedView = viewToken?.trim();
    if (trimmedView) params.view = trimmedView;
    const trimmedAuth = authToken?.trim();
    if (trimmedAuth) params.auth = trimmedAuth;
    const trimmedEdit = editSecret?.trim();
    if (trimmedEdit && !trimmedView) params.edit = trimmedEdit;
    this.linkHeaders = {};
    if (!pass) {
      for (const key of ["view", "auth", "edit"] as const) {
        if (params[key]) this.linkHeaders[ROOM_HEADERS[key]] = params[key];
      }
    }
    this.provider = new WebsocketProvider(wsBase, roomId, this.ydoc, {
      connect: collaborationEnabled && !pass,
      params: pass ? {} : params,
      maxBackoffTime: MAX_RETRY_MS,
    });
    if (collaborationEnabled && !this.readOnly) {
      const kept = loadUnsent(roomId);
      if (kept) {
        Y.applyUpdate(this.ydoc, kept.update, "unsent");
        this.hasCopy = true;
        this.restoredUnsent = !kept.sent;
      }
    }
    this.user = user;
    setAwarenessUser(this.provider, user, this.pass?.guest);
    // Registered before the editor mounts, so it runs before carets are drawn.
    this.provider.awareness.on(
      "change",
      ({ added, updated }: { added: number[]; updated: number[] }) => {
        const states = this.provider.awareness.getStates();
        for (const id of added.concat(updated)) {
          if (id !== this.ydoc.clientID) cleanAwarenessUser(states.get(id));
        }
      },
    );

    // Without the AI's origin, undo after Accept would skip the AI's edit and
    // take back what the person typed before it.
    this.undoManager = new Y.UndoManager(this.ytext, {
      trackedOrigins: new Set([null, AI_EDIT_ORIGIN, IMPORT_ORIGIN]),
    });

    this.textObserve = () => {
      this.callbacks.onTextChange(this.ytext.toString());
    };
    this.ytext.observe(this.textObserve);

    this.onStatus = (event: { status: string }) => {
      if (
        event.status === "connected" ||
        event.status === "disconnected" ||
        event.status === "connecting"
      ) {
        if (event.status === "disconnected" && this.tooLargeToSync) {
          this.provider.disconnect();
        }
        this.collabStatus = event.status;
        this.callbacks.onCollabStatus(event.status);
      }
    };
    this.onAwarenessChange = () => {
      this.scheduleEmitPeers();
    };

    this.maybeSeed = (synced: boolean) => {
      if (!synced || this.seeded) return;
      this.seeded = true;
      if (!this.readOnly && this.ytext.length === 0) {
        const seed = this.emptyRoomSeed || this.localSeed;
        if (seed) {
          this.ydoc.transact(() => {
            this.ytext.insert(0, seed);
          }, "seed");
          this.undoManager.clear();
        }
      }
      this.callbacks.onTextChange(this.ytext.toString());
    };

    if (collaborationEnabled) {
      this.collabStatus = "connecting";
      this.callbacks.onCollabStatus("connecting");
      this.provider.on("status", this.onStatus);
      this.provider.awareness.on("change", this.onAwarenessChange);
      this.scheduleEmitPeers();
      this.provider.on("sync", this.maybeSeed);
      this.provider.on("sync", this.onSync);
      this.provider.on("connection-close", this.onConnectionClose);
      this.ydoc.on("update", this.onDocUpdate);
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", this.onVisibility);
        window.addEventListener("beforeunload", this.onBeforeUnload);
        window.addEventListener("pagehide", this.keepUnsent);
        window.addEventListener("online", this.onOnline);
      }
      // The page got a pass moments ago to find out what may be done here.
      if (pass) void this.join(pass, pass.get());
    } else {
      this.collabStatus = "local";
      this.callbacks.onCollabStatus("local");
      this.peerCount = 1;
      this.emitPeers();
      if (this.ytext.length === 0 && this.localSeed) {
        this.ydoc.transact(() => {
          this.ytext.insert(0, this.localSeed!);
        }, "local-seed");
        this.undoManager.clear();
      }
      this.callbacks.onTextChange(this.ytext.toString());
    }
  }

  /** Full document text (single source of truth). */
  getText(): string {
    return this.ytext.toString();
  }

  getClientId(): number {
    return this.ydoc.clientID;
  }

  getCollabStatus(): CollabStatus {
    return this.collabStatus;
  }

  getPeerCount(): number {
    return this.peerCount;
  }

  /** Latest known room occupants (includes the local user). */
  getPeers(): PeerInfo[] {
    return this.peers;
  }

  /**
   * Broadcast whether the local user is composing a chat message.
   *
   * Sets a timestamp in awareness so peers can show a "typing…" indicator.
   * Re-emitting while active refreshes the heartbeat; the flag auto-clears
   * after TYPING_TIMEOUT_MS so a crashed tab can't leave a ghost "typing".
   */
  publishTyping(active: boolean): void {
    if (this.collabStatus === "local") return;
    if (this.typingTimer) {
      clearTimeout(this.typingTimer);
      this.typingTimer = null;
    }
    if (active) {
      this.provider.awareness.setLocalStateField("typing", Date.now());
      this.typingTimer = setTimeout(() => {
        this.provider.awareness.setLocalStateField("typing", null);
      }, TYPING_TIMEOUT_MS);
    } else {
      this.provider.awareness.setLocalStateField("typing", null);
    }
  }

  /**
   * A refused join looks like any lost connection, so ask why. If the reader
   * places are taken, stop the few-second retries and come back slowly. If the
   * link no longer works, stop.
   */
  private async checkRefused(): Promise<void> {
    if (this.checkingFull) return;
    if (!this.readOnly) {
      // A pass says by itself whether it still works; a bare room has no link.
      if (this.pass || !this.linkHeaders[ROOM_HEADERS.edit]) return;
      if (Date.now() - this.linkCheckedAt < LINK_CHECK_MS) return;
      this.linkCheckedAt = Date.now();
    }
    this.checkingFull = true;
    const reason = await this.whyRefused().catch(() => null);
    const denied = reason === "denied" && !this.pass;
    const meta = denied ? await fetchRoomMeta(this.roomId).catch(() => null) : null;
    this.checkingFull = false;
    if (this.destroyed || this.refused || this.provider.synced) return;
    if (denied) {
      // Without a team nobody took access away: the room may just be gone, and
      // this copy may be all that is left of the text. A member of the team it
      // moved to can still open it, and then the copy is sent.
      if (meta) this.refuse("link", { keepCopy: !meta.teamId || knowsTeam(meta.teamId) });
      else this.linkCheckedAt = 0;
      return;
    }
    if (reason === "expired" && !this.pass) {
      this.keepWholeNote();
      this.refuse("expired");
      return;
    }
    if (reason === "locked" && !this.pass) {
      this.disconnect();
      this.setStatus("disconnected");
      this.retryTimer = setTimeout(this.onLocked, NEW_UNLOCK_MS);
      return;
    }
    if (reason !== "full") {
      // A place may have come free; go back to the normal retries.
      if (this.readersFull && !this.provider.shouldConnect) this.connect();
      return;
    }
    this.readersFull = true;
    this.fullChecks += 1;
    this.disconnect();
    this.collabStatus = "disconnected";
    this.callbacks.onCollabStatus("disconnected");
    if (this.fullTimer) clearTimeout(this.fullTimer);
    this.fullTimer = setTimeout(
      () => this.connect(),
      embedRetryDelay(this.fullChecks, true),
    );
  }

  private async whyRefused(): ReturnType<typeof whyReaderRefused> {
    const headers: Record<string, string> = this.pass
      ? { [PASS_HEADER]: await this.pass.get() }
      : this.linkHeaders;
    return whyReaderRefused(this.roomId, headers);
  }

  private connect(): void {
    if (this.pass) void this.join(this.pass, this.pass.renew());
    else this.provider.connect();
  }

  private disconnect(): void {
    this.joins += 1;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.provider.disconnect();
  }

  /** Joins a team room once its pass is here. */
  private async join(pass: TeamRoomPass, coming: Promise<string>): Promise<void> {
    this.joins += 1;
    const join = this.joins;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.setStatus("connecting");
    try {
      const value = await coming;
      if (join !== this.joins) return;
      if ((pass.access === "view") !== this.readOnly) {
        // Starting over as a reader would drop text that only this tab has.
        if (this.unsynced || this.restoredUnsent) this.refuse("read-only");
        else this.onAccessChange();
        return;
      }
      setAwarenessUser(this.provider, this.user, pass.guest);
      this.provider.params = { [PASS_PARAM]: value };
      this.provider.connect();
    } catch (error) {
      if (join !== this.joins) return;
      const problem = passProblem(error);
      if (problem !== "unreachable") {
        this.refuse(problem);
        return;
      }
      this.setStatus("disconnected");
      this.joinLater();
    }
  }

  private joinLater(): void {
    const wait = Math.min(100 * 2 ** this.failedJoins, MAX_RETRY_MS);
    this.failedJoins += 1;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), wait);
  }

  /**
   * Stops joining. Someone whose access ended keeps no copy in this browser;
   * someone who is only signed out does, and it is sent after they sign in.
   * `closing`: called while the connection is being closed already.
   */
  private refuse(reason: JoinRefusal, { closing = false, keepCopy = false } = {}): void {
    this.refused = reason;
    if (this.fullTimer) clearTimeout(this.fullTimer);
    this.readersFull = false;
    if ((reason === "no-access" || reason === "link") && !keepCopy) this.dropCopy();
    else this.keepUnsent();
    if (closing) {
      this.provider.shouldConnect = false;
      this.provider.disconnectBc();
    } else {
      this.disconnect();
    }
    this.setStatus("disconnected");
    this.notifyConnection();
  }

  private dropCopy(): void {
    this.mayKeepCopy = false;
    this.hasCopy = false;
    this.restoredUnsent = false;
    if (this.unsentTimer) clearTimeout(this.unsentTimer);
    if (this.clearUnsentTimer) clearTimeout(this.clearUnsentTimer);
    this.unsentTimer = null;
    this.clearUnsentTimer = null;
    clearUnsent(this.roomId);
  }

  private setStatus(status: CollabStatus): void {
    this.collabStatus = status;
    this.callbacks.onCollabStatus(status);
  }

  private readonly connectionListeners = new Set<() => void>();

  /** Called when what the connection banner should say changes. */
  subscribeConnection = (listener: () => void): (() => void) => {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  };

  private notifyConnection(): void {
    for (const listener of this.connectionListeners) listener();
  }

  /** Force the collab transport to re-establish (used by reconnect CTA). */
  reconnect(): void {
    this.tooLargeToSync = false;
    // Asked for by someone who was told their unsent changes will go.
    if (this.refused === "read-only") {
      this.unsynced = false;
      this.dropCopy();
    }
    this.refused = null;
    this.linkCheckedAt = 0;
    this.notifyConnection();
    if (this.fullTimer) clearTimeout(this.fullTimer);
    this.disconnect();
    this.connect();
  }

  /**
   * Attach (or refresh) callbacks. On first attach, emits the current
   * text/status/peer values so late subscribers never miss state.
   */
  setCallbacks(callbacks: Partial<WorkspaceCallbacks>): void {
    this.callbacks = { ...this.callbacks, ...callbacks };
    if (this.callbacksAttached) return;
    this.callbacksAttached = true;
    this.callbacks.onTextChange(this.ytext.toString());
    this.callbacks.onCollabStatus(this.collabStatus);
    this.peers = [];
    this.emitPeers();
  }

  /** Update the awareness user (e.g. display-name change). */
  setUser(user: CollabUser): void {
    this.user = user;
    setAwarenessUser(this.provider, user, this.pass?.guest);
  }

  /**
   * Apply (or replace) the local autosave seed if the buffer is empty.
   *
   * In collab mode the seed is only applied after the first sync (via
   * `maybeSeed`), so a pre-sync insert cannot later be appended by the
   * server's copy of the same content.
   */
  setLocalSeed(seed: string | null): void {
    this.localSeed = seed?.trim() ?? null;
    if (this.readOnly || !this.localSeed || this.ytext.length > 0) return;
    if (this.collaborationEnabled && !this.seeded) return;
    this.ydoc.transact(() => {
      this.ytext.insert(0, this.localSeed!);
    }, "local-seed");
    this.undoManager.clear();
  }

  /** Run a mutation inside a Yjs transaction (undo-scoped by origin). */
  transact(fn: (ytext: Y.Text) => void, origin?: string): void {
    if (this.readOnly) return;
    this.ydoc.transact(() => fn(this.ytext), origin);
  }

  /**
   * Make the buffer read `content` (syncs to all peers). Only the parts that
   * differ are touched, so peers keep their carets and unsynced typing.
   */
  replaceAll(content: string, origin: string): void {
    if (this.readOnly) return;
    this.transact((ytext) => applyTextDiff(ytext, content), origin);
  }

  /** Put a file's text in place of the note, as one step that undo takes back. */
  importText(content: string): void {
    this.undoManager.stopCapturing();
    this.replaceAll(content, IMPORT_ORIGIN);
    this.undoManager.stopCapturing();
  }

  /** Follow the note from now on, for an AI edit made from this text. */
  trackNote(): NoteTracker {
    return new NoteTracker(this.ytext);
  }

  /** Apply a Version history checkpoint to the live note (syncs to peers). */
  restoreSnapshotText(content: string): void {
    this.replaceAll(content, "snapshot-restore");
  }

  appendChatMessage(msg: RoomChatMessage): void {
    if (this.readOnly) return;
    this.ydoc.transact(() => {
      this.ychat.push([msg]);
    }, "chat");
  }

  /** Subscribe to the shared room chat array; returns unsubscribe. */
  subscribeChat(cb: (messages: RoomChatMessage[]) => void): () => void {
    const emit = () => cb(this.readChat());
    emit();
    this.ychat.observe(emit);
    return () => {
      this.ychat.unobserve(emit);
    };
  }

  private readChat(): RoomChatMessage[] {
    return this.ychat.toArray().filter(isRoomChatMessage);
  }

  /** Rebuild the peer list from awareness (user + typing), then emit. */
  private emitPeers(): void {
    const now = Date.now();
    const list: PeerInfo[] = [];
    this.provider.awareness.getStates().forEach((state, clientId) => {
      const user = readAwarenessUser(state);
      if (!user) return;
      const typingAt = readTypingAt(state);
      list.push({
        clientId,
        name: user.name,
        color: user.color,
        colorLight: user.colorLight,
        avatarUrl: user.avatarUrl,
        guest: user.guest,
        typing: typingAt != null && now - typingAt < TYPING_TIMEOUT_MS,
      });
    });
    list.sort((a, b) =>
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    );
    // Every caret move lands here, and telling React draws the whole page again.
    // Off line it is told anyway: the banner reads plain fields as it draws.
    const same =
      this.collabStatus === "connected" &&
      JSON.stringify(list) === JSON.stringify(this.peers);
    if (!same) {
      this.peers = list;
      this.peerCount = list.length;
      this.callbacks.onPeersChange(list);
    }

    // Re-check once the typing window lapses even if the typing peer goes
    // silent (or crashes) — otherwise their flag would linger until awareness GC.
    if (this.typingRefreshTimer) {
      clearTimeout(this.typingRefreshTimer);
      this.typingRefreshTimer = null;
    }
    if (list.some((peer) => peer.typing)) {
      this.typingRefreshTimer = setTimeout(() => {
        this.typingRefreshTimer = null;
        this.emitPeers();
      }, TYPING_TIMEOUT_MS);
    }
  }

  /** Debounce peer emission so cursor churn doesn't spam React state. */
  private scheduleEmitPeers(): void {
    if (this.peersDirty) return;
    this.peersDirty = true;
    this.peersTimer = setTimeout(() => {
      this.peersDirty = false;
      this.peersTimer = null;
      this.emitPeers();
    }, PEERS_EMIT_DEBOUNCE_MS);
  }

  destroy(): void {
    this.keepUnsent();
    this.destroyed = true;
    this.joins += 1;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.clearUnsentTimer) clearTimeout(this.clearUnsentTimer);
    if (this.fullTimer) clearTimeout(this.fullTimer);
    if (this.peersTimer) {
      clearTimeout(this.peersTimer);
      this.peersTimer = null;
    }
    if (this.typingTimer) {
      clearTimeout(this.typingTimer);
      this.typingTimer = null;
    }
    if (this.typingRefreshTimer) {
      clearTimeout(this.typingRefreshTimer);
      this.typingRefreshTimer = null;
    }
    if (this.hiddenTimer) {
      clearTimeout(this.hiddenTimer);
      this.hiddenTimer = null;
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
      window.removeEventListener("beforeunload", this.onBeforeUnload);
      window.removeEventListener("pagehide", this.keepUnsent);
      window.removeEventListener("online", this.onOnline);
    }
    this.ytext.unobserve(this.textObserve);
    if (this.collabStatus !== "local") {
      this.provider.off("status", this.onStatus);
      this.provider.awareness.off("change", this.onAwarenessChange);
    }
    this.provider.destroy();
    this.undoManager.destroy();
    this.sketches.destroy();
    this.ydoc.destroy();
  }
}
