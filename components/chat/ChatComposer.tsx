"use client";

import {
  type KeyboardEvent,
  type RefObject,
  useRef,
  useState,
} from "react";
import { mentionsAi, AI_MENTION_TAG } from "@/lib/chat-mentions";
import type { AiModelId } from "@/lib/ai-providers";
import type { SelectionContextPreview } from "@/lib/ai-chat-context";
import {
  textHasSlashCommand,
  type SlashCommand,
} from "@/lib/slash-commands";
import { ChatContextChip } from "@/components/chat/ChatContextChip";
import { ChatModelPicker } from "@/components/chat/ChatModelPicker";
import { highlightComposerInput } from "@/components/chat/ComposerInputHighlight";
import { MentionMenu } from "@/components/chat/MentionMenu";
import { SlashMenu } from "@/components/chat/SlashMenu";
import { SendIcon, StopIcon } from "@/components/chat/icons";
import { ChatModeChips } from "@/components/chat/ChatModeChips";
import type { AiChatMode } from "@/lib/ai-room-prefs";
import type { RoomChatMessage } from "@/lib/room-chat";

type ChatComposerProps = {
  input: string;
  busy: boolean;
  model: AiModelId;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  mentionOpen: boolean;
  filteredMentions: string[];
  mentionIndex: number;
  onInputChange: (value: string, caret: number) => void;
  onModelChange: (model: AiModelId) => void;
  onSend: () => void;
  onCancel?: () => void;
  onMentionSelect: (tag: string) => void;
  onMentionIndexChange: (index: number) => void;
  onMentionClose: () => void;
  slashOpen?: boolean;
  filteredSlashCommands?: SlashCommand[];
  slashIndex?: number;
  onSlashSelect?: (command: SlashCommand) => void;
  onSlashIndexChange?: (index: number) => void;
  onSlashClose?: () => void;
  /** Studio-only: show / hint in placeholder. */
  slashCommandsEnabled?: boolean;
  /** View-only rooms: hide send UI, show explanation. */
  readOnly?: boolean;
  /** Active editor selection attached to the next @vimothy turn. */
  selectionPreview?: SelectionContextPreview | null;
  onHideSelectionChip?: () => void;
  /** Studio breeze accent on the model picker (#60). */
  modelPickerVariant?: "studio" | "forge";
  /** Input queued for after the AI finishes (one-shot hold). */
  queuedLabel?: string | null;
  onClearQueuedSend?: () => void;
  /** Soft reply target (AI reply continues without @mention). */
  replyTarget?: RoomChatMessage | null;
  onClearReply?: () => void;
  /** Ask vs Edit (#129). Shown when onChatModeChange is provided. */
  chatMode?: AiChatMode;
  onChatModeChange?: (mode: AiChatMode) => void;
};

export function ChatComposer({
  input,
  busy,
  model,
  inputRef,
  mentionOpen,
  filteredMentions,
  mentionIndex,
  onInputChange,
  onModelChange,
  onSend,
  onCancel,
  onMentionSelect,
  onMentionIndexChange,
  onMentionClose,
  slashOpen = false,
  filteredSlashCommands = [],
  slashIndex = 0,
  onSlashSelect,
  onSlashIndexChange,
  onSlashClose,
  slashCommandsEnabled = false,
  readOnly = false,
  selectionPreview = null,
  onHideSelectionChip,
  modelPickerVariant = "forge",
  queuedLabel = null,
  onClearQueuedSend,
  replyTarget = null,
  onClearReply,
  chatMode = "edit",
  onChatModeChange,
}: ChatComposerProps) {
  const [shellFocused, setShellFocused] = useState(false);
  const highlightRef = useRef<HTMLDivElement>(null);

  if (readOnly) {
    return (
      <div className="vt-chat-composer-wrap">
        <p className="vt-chat-composer__hint px-1 py-2">
          View-only link — you can follow the room chat but not post.
        </p>
      </div>
    );
  }

  const syncHighlightScroll = (el: HTMLTextAreaElement) => {
    const mirror = highlightRef.current;
    if (!mirror) return;
    mirror.scrollTop = el.scrollTop;
    mirror.scrollLeft = el.scrollLeft;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen && filteredMentions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        onMentionIndexChange((mentionIndex + 1) % filteredMentions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        onMentionIndexChange(
          (mentionIndex - 1 + filteredMentions.length) % filteredMentions.length,
        );
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        onMentionSelect(filteredMentions[mentionIndex] ?? AI_MENTION_TAG);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onMentionClose();
        return;
      }
    }

    if (slashOpen && onSlashSelect) {
      if (filteredSlashCommands.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          onSlashIndexChange?.(
            (slashIndex + 1) % filteredSlashCommands.length,
          );
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          onSlashIndexChange?.(
            (slashIndex - 1 + filteredSlashCommands.length) %
              filteredSlashCommands.length,
          );
          return;
        }
        // Only Enter commits a menu pick into the text as `/id`.
        if (e.key === "Enter") {
          e.preventDefault();
          const cmd = filteredSlashCommands[slashIndex];
          if (cmd) onSlashSelect(cmd);
          return;
        }
        // Tab / Space close the menu without inserting — keep typing freely.
        if (e.key === "Tab") {
          e.preventDefault();
          onSlashClose?.();
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onSlashClose?.();
        return;
      }
      if (e.key === " " && filteredSlashCommands.length > 0) {
        onSlashClose?.();
        // Do not preventDefault — space is typed into the field.
        return;
      }
    }

    if (e.key === "Escape" && replyTarget && onClearReply) {
      e.preventDefault();
      onClearReply();
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  };

  const hasSlash = textHasSlashCommand(input);
  const canSend = input.trim().length > 0;

  return (
    <div className="vt-chat-composer-wrap">
      {selectionPreview && (mentionsAi(input) || hasSlash) ? (
        <ChatContextChip
          preview={selectionPreview}
          onClear={onHideSelectionChip}
        />
      ) : null}

      {replyTarget && onClearReply ? (
        <div className="vt-chat-reply-bar">
          <div className="vt-chat-reply-bar__quote">
            <span className="vt-chat-reply-bar__author">
              {replyTarget.role === "ai" ? "Vimothy" : replyTarget.authorName}
            </span>
            <span className="vt-chat-reply-bar__preview">
              {replyTarget.text.replace(/\s+/g, " ").slice(0, 72)}
            </span>
          </div>
          {replyTarget.role === "ai" ? (
            <span className="vt-chat-reply-bar__hint">continues AI</span>
          ) : null}
          <button
            type="button"
            className="vt-chat-reply-bar__clear"
            onClick={onClearReply}
            aria-label="Cancel reply"
          >
            ×
          </button>
        </div>
      ) : null}

      {mentionOpen ? (
        <MentionMenu
          suggestions={filteredMentions}
          activeIndex={mentionIndex}
          onSelect={onMentionSelect}
        />
      ) : null}

      {slashOpen && !mentionOpen ? (
        <SlashMenu
          commands={filteredSlashCommands}
          activeIndex={slashIndex}
          onSelect={onSlashSelect ?? (() => {})}
        />
      ) : null}

      <div
        className={
          shellFocused || busy
            ? "vt-chat-composer__shell vt-chat-composer__shell--focused"
            : "vt-chat-composer__shell"
        }
        data-busy={busy ? "true" : undefined}
        data-variant={modelPickerVariant}
      >
        <div className="vt-chat-composer__input-area">
          <div className="vt-chat-composer__input-stack">
            <div
              ref={highlightRef}
              className="vt-chat-composer__highlight"
              aria-hidden
            >
              {input ? highlightComposerInput(input) : "\u00a0"}
            </div>
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => {
                const value = e.target.value;
                onInputChange(value, e.target.selectionStart ?? value.length);
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
                syncHighlightScroll(el);
              }}
              onScroll={(e) => syncHighlightScroll(e.currentTarget)}
              onKeyUp={(e) => {
                const el = e.currentTarget;
                onInputChange(el.value, el.selectionStart ?? el.value.length);
              }}
              onClick={(e) => {
                const el = e.currentTarget;
                onInputChange(el.value, el.selectionStart ?? el.value.length);
              }}
              onFocus={() => setShellFocused(true)}
              onBlur={() => setShellFocused(false)}
              onKeyDown={onKeyDown}
              rows={2}
              placeholder={
                replyTarget?.role === "ai"
                  ? "Continue with Vimothy…"
                  : replyTarget
                    ? "Write a reply…"
                    : slashCommandsEnabled
                      ? "Message…  (/ for commands)"
                      : "Message…"
              }
              aria-label="Chat message"
              enterKeyHint="send"
              className="vt-chat-composer__field"
              spellCheck={false}
            />
          </div>
        </div>
        <div className="vt-chat-composer__toolbar">
          {onChatModeChange ? (
            <ChatModeChips
              mode={chatMode}
              onChange={onChatModeChange}
              disabled={busy}
            />
          ) : null}
          <ChatModelPicker
            model={model}
            onChange={onModelChange}
            disabled={busy}
            variant={modelPickerVariant}
          />
          {busy && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="vt-chat-send vt-chat-send--active"
              aria-label="Stop AI"
              title="Stop"
            >
              <StopIcon />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={!canSend}
              className={
                canSend
                  ? "vt-chat-send vt-chat-send--active"
                  : "vt-chat-send"
              }
              aria-label={busy ? "Queue message" : "Send message"}
            >
              <SendIcon />
            </button>
          )}
        </div>
      </div>

      {queuedLabel && onClearQueuedSend ? (
        <div className="vt-chat-composer__queued">
          <span className="vt-chat-composer__queued-label">
            Queued: <span className="font-mono">{queuedLabel}</span>
          </span>
          <button
            type="button"
            className="vt-chat-composer__queued-clear"
            onClick={onClearQueuedSend}
            aria-label="Cancel queued message"
          >
            ×
          </button>
        </div>
      ) : busy ? (
        <p className="vt-chat-composer__hint">
          Vimothy is responding… type to queue a follow-up
        </p>
      ) : slashCommandsEnabled && !input.trim() && !replyTarget ? (
        <p className="vt-chat-composer__hint">
          {chatMode === "ask" ? (
            <>
              Ask mode — answers only · switch to Edit to change the note
            </>
          ) : (
            <>
              Type <span className="font-mono">/</span> for commands ·{" "}
              <span className="font-mono">@{AI_MENTION_TAG}</span> to ask Vimothy
            </>
          )}
        </p>
      ) : null}
    </div>
  );
}
