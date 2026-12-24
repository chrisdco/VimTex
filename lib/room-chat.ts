/** Shared room chat message stored in Y.Array("chat"). */
export type RoomChatMessage = {
  id: string;
  /** Yjs client id of the author. */
  clientId: number;
  authorName: string;
  authorColor: string;
  role: "user" | "ai";
  /** Display text (may include @ai / @vimtex). */
  text: string;
  /** True if this user message invoked the model. */
  mentionAi: boolean;
  createdAt: number;
  /** Optional full-document replacement from an AI turn. */
  documentEdit?: string | null;
  /** Model id that produced this AI reply (#60). */
  model?: string | null;
  /** Provider label (openrouter / opencode / …). */
  provider?: string | null;
  /** Which API key served the turn. */
  keySource?: "user" | "server" | null;
  /** Token usage when the provider reported it. */
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  } | null;
  /** Soft reply target shown in the bubble (not a hard thread). */
  replyTo?: {
    id: string;
    authorName: string;
    preview: string;
  } | null;
};

function optional(value: unknown, type: "string" | "number" | "boolean") {
  return value == null || typeof value === type;
}

/**
 * Anyone with an edit link can put anything in the shared chat array, and it is
 * saved with the room. A field of the wrong type would crash the page for
 * everyone who opens the room, so such entries are not shown.
 */
export function isRoomChatMessage(value: unknown): value is RoomChatMessage {
  if (!value || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  const reply = m.replyTo as Record<string, unknown> | null | undefined;
  const usage = m.usage as Record<string, unknown> | null | undefined;
  return (
    typeof m.id === "string" &&
    typeof m.text === "string" &&
    [
      "authorName",
      "authorColor",
      "role",
      "documentEdit",
      "model",
      "provider",
      "keySource",
    ].every((key) => optional(m[key], "string")) &&
    ["clientId", "createdAt"].every((key) => optional(m[key], "number")) &&
    optional(m.mentionAi, "boolean") &&
    (reply == null ||
      (typeof reply === "object" &&
        ["id", "authorName", "preview"].every((key) =>
          optional(reply[key], "string"),
        ))) &&
    (usage == null ||
      (typeof usage === "object" &&
        ["inputTokens", "outputTokens", "totalTokens"].every((key) =>
          optional(usage[key], "number"),
        )))
  );
}

export function newChatMessageId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function formatRelativeTime(ts: number, now = Date.now()): string {
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 45) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}
