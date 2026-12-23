import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { getCollabWsBase } from "@/lib/collab";
import { ROOM_HEADERS, YJS_TEXT_KEY, roomApiPath } from "@/lib/collab-contract";
import { embedRetryDelay } from "@/lib/embed-retry";
import { fetchRoomMeta } from "@/lib/room-meta";

export type EmbedPhase =
  | "loading"
  /** Connected; text follows the room. */
  | "live"
  /** Connection lost; the last text stays on screen. */
  | "offline"
  /** Never connected: the service is down or out of reach. Keeps trying. */
  | "unavailable"
  /** Every reader place is taken. Keeps trying, slowly. */
  | "full"
  | "expired"
  | "locked"
  /** The view token does not open this room. */
  | "denied";

export type EmbedSnapshot = { phase: EmbedPhase; text: string | null };

/** Ends for good: the reader has to reload or get a new link. */
const FINAL: readonly EmbedPhase[] = ["expired", "locked", "denied"];

/** y-websocket drops a silent socket after 30 s; ask for changes before that. */
const RESYNC_MS = 20_000;
/** An open socket keeps the room server awake, so let go in hidden tabs. */
const HIDDEN_DISCONNECT_MS = 60_000;
/** setTimeout overflows above this and would fire at once. */
const TIMER_MAX_MS = 2_147_000_000;

/**
 * Read-only room reader for /embed. Sends no presence, so readers of a course
 * page do not show up as people in the room, and stores nothing in the browser.
 */
export class EmbedViewer {
  private readonly doc = new Y.Doc();
  private readonly text = this.doc.getText(YJS_TEXT_KEY);
  private provider: WebsocketProvider | null = null;
  private state: EmbedSnapshot = { phase: "loading", text: null };
  private failures = 0;
  private destroyed = false;
  private paused = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly roomId: string,
    private readonly viewToken: string,
    private readonly onChange: (state: EmbedSnapshot) => void,
  ) {
    this.text.observe(this.onText);
    document.addEventListener("visibilitychange", this.onVisibility);
    void this.open();
  }

  destroy(): void {
    this.destroyed = true;
    for (const timer of [this.retryTimer, this.hiddenTimer, this.expiryTimer]) {
      if (timer) clearTimeout(timer);
    }
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.provider?.destroy();
    this.doc.destroy();
  }

  /** Ask the room about itself first, then join. Also used after a lost join. */
  private async open(): Promise<void> {
    this.retryTimer = null;
    let phase: EmbedPhase | null = null;
    try {
      const meta = await fetchRoomMeta(this.roomId);
      if (meta.expired) phase = "expired";
      else if (meta.requiresPassword) phase = "locked";
      else if (this.failures > 0) phase = await this.whyRefused();
      if (!phase) this.watchExpiry(meta.expiresAt);
    } catch {
      this.retryLater();
      return;
    }
    if (this.destroyed || this.paused) return;
    if (phase === "full") {
      this.retryLater(true);
      return;
    }
    if (phase) {
      this.finish(phase);
      return;
    }
    this.connect();
  }

  /** Reading the checkpoint list needs the same capability as joining. */
  private async whyRefused(): Promise<"denied" | "full" | null> {
    const res = await fetch(roomApiPath(this.roomId, "/snapshots"), {
      headers: { [ROOM_HEADERS.view]: this.viewToken },
    });
    if (res.status === 403) return "denied";
    // Only the Worker limits readers; the Node server never sends this.
    const body = (await res.json().catch(() => null)) as {
      readersFull?: boolean;
    } | null;
    return body?.readersFull === true ? "full" : null;
  }

  private connect(): void {
    if (this.provider) {
      this.provider.connect();
      return;
    }
    const provider = new WebsocketProvider(
      getCollabWsBase(),
      this.roomId,
      this.doc,
      {
        connect: false,
        params: { view: this.viewToken },
        resyncInterval: RESYNC_MS,
        // Other tabs may hold local, unsynced edits; show the room's text only.
        disableBc: true,
      },
    );
    provider.awareness.setLocalState(null);
    provider.on("sync", (synced: boolean) => {
      if (!synced) return;
      this.failures = 0;
      this.set({ phase: "live", text: this.text.toString() });
    });
    provider.on("connection-close", () => {
      if (this.destroyed || this.paused) return;
      // Take over from y-websocket: a refused join would retry in a tight loop.
      provider.shouldConnect = false;
      this.retryLater();
    });
    this.provider = provider;
    provider.connect();
  }

  private retryLater(roomFull = false): void {
    if (this.destroyed || this.paused || FINAL.includes(this.state.phase)) return;
    this.failures += 1;
    // The first miss is often a network blip; check once before saying so.
    if (roomFull) this.set({ ...this.state, phase: "full" });
    else if (this.state.text != null) this.set({ ...this.state, phase: "offline" });
    else if (this.failures > 1) this.set({ phase: "unavailable", text: null });
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(
      () => void this.open(),
      embedRetryDelay(this.failures, roomFull),
    );
  }

  private watchExpiry(expiresAt: number | null): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    if (expiresAt == null) return;
    const wait = Math.max(0, expiresAt - Date.now()) + 500;
    if (wait > TIMER_MAX_MS) return;
    // Ask again instead of assuming: the owner may have extended the room.
    this.expiryTimer = setTimeout(() => void this.recheckExpiry(), wait);
  }

  private async recheckExpiry(): Promise<void> {
    try {
      const meta = await fetchRoomMeta(this.roomId);
      if (this.destroyed) return;
      if (meta.expired) this.finish("expired");
      else this.watchExpiry(meta.expiresAt);
    } catch {
      // The socket closing will start the normal retry path.
    }
  }

  private finish(phase: EmbedPhase): void {
    this.set({ phase, text: null });
    this.provider?.disconnect();
  }

  private readonly onText = () => {
    if (this.state.phase === "live") {
      this.set({ phase: "live", text: this.text.toString() });
    }
  };

  private readonly onVisibility = () => {
    if (this.hiddenTimer) clearTimeout(this.hiddenTimer);
    this.hiddenTimer = null;
    if (document.visibilityState === "hidden") {
      this.hiddenTimer = setTimeout(() => {
        this.paused = true;
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.provider?.disconnect();
      }, HIDDEN_DISCONNECT_MS);
      return;
    }
    if (!this.paused) return;
    this.paused = false;
    if (!FINAL.includes(this.state.phase)) void this.open();
  };

  private set(next: EmbedSnapshot): void {
    if (this.destroyed || FINAL.includes(this.state.phase)) return;
    if (next.phase === this.state.phase && next.text === this.state.text) return;
    this.state = next;
    this.onChange(next);
  }
}
