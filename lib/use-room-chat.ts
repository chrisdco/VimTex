"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { earliestEditMarkerIndex } from "@/lib/ai-chat";
import { askAboutNote } from "@/lib/ai-ask";
import { applyResolvedEdit, type LiveAiEdit } from "@/lib/ai-live-edit";
import {
  packAiChatContext,
  selectionContextPreview,
  type EditorContextSnapshot,
  type SelectionContextPreview,
} from "@/lib/ai-chat-context";
import { buildAuxiliaryAiContext } from "@/lib/ai-aux-context";
import { buildAiHistoryFromRoomChat } from "@/lib/ai-chat-history";
import { postAiChat, streamAiChat } from "@/lib/ai-client";
import { formatAiError, isAbortError } from "@/lib/ai-errors";
import {
  aiFeatureEnabled,
  aiMayMutateDocument,
} from "@/lib/ai-features";
import { isDerivationCoachInstruction } from "@/lib/derivation-coach";
import { isStudyInstruction } from "@/lib/study-commands";
import {
  DEFAULT_AI_MODEL,
  providerForModel,
  type AiModelId,
} from "@/lib/ai-providers";
import {
  AI_MENTION_SUGGESTIONS,
  AI_MENTION_TAG,
  mentionsAi,
  stripAiMention,
} from "@/lib/chat-mentions";
import {
  AI_ROOM_PREFS_EVENT,
  DEFAULT_AI_CHAT_MODE,
  DEFAULT_AI_TEMPERATURE,
  loadAiRoomPrefs,
  resolveAiChatMode,
  resolveAiRoomModel,
  saveAiRoomPrefs,
  type AiChatMode,
} from "@/lib/ai-room-prefs";
import { loadChatModel, saveChatModel } from "@/lib/chat-model-storage";
import {
  newChatMessageId,
  type RoomChatMessage,
} from "@/lib/room-chat";
import {
  buildSlashInstruction,
  filterSlashCommands,
  insertSlashCommandToken,
  mergeSlashCommands,
  parseSlashCommandsInText,
  SLASH_COMMANDS,
  type SlashCommand,
} from "@/lib/slash-commands";
import type { AiEditSource } from "@/lib/ai-review-store";
import { useAiChromePrefs } from "@/lib/use-ai-chrome-prefs";
import { notify } from "@/lib/toasts";
import type { CollabUser } from "@/lib/types";
import type { UiVariant } from "@/lib/ui-variant";
import { useAiReview } from "@/components/ai/AiReviewProvider";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";

export type UseRoomChatOptions = {
  open: boolean;
  chatReady: boolean;
  user: CollabUser;
  /** Shell that owns this chat — drives AI feature gate (#59). */
  shell: UiVariant;
  /**
   * Also mirror model to the global chat-model key (Forge).
   * Per-room model always persists when a room id is available (#60).
   */
  persistModel?: boolean;
  /** Live editor snapshot for context packing (#57). */
  getEditorContext?: () => EditorContextSnapshot | null;
};

/**
 * Shared room-chat controller for Studio and Forge skins.
 * Owns subscription, composer state, @vimothy AI invoke, and typing heartbeat.
 * Document proposals go through AiReviewStore (not local React state).
 */
export function useRoomChat({
  open,
  chatReady,
  user,
  shell,
  persistModel = true,
  getEditorContext,
}: UseRoomChatOptions) {
  const workspace = useWorkspace();
  const roomId = workspace?.roomId ?? null;
  const review = useAiReview();
  const { prefs: chromePrefs } = useAiChromePrefs();
  const [model, setModelState] = useState<AiModelId>(DEFAULT_AI_MODEL);
  const [temperature, setTemperatureState] = useState(DEFAULT_AI_TEMPERATURE);
  const [chatMode, setChatModeState] = useState<AiChatMode>(DEFAULT_AI_CHAT_MODE);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<RoomChatMessage[]>([]);
  const [busy, setBusyState] = useState(false);
  const busyRef = useRef(false);
  const setBusy = useCallback((next: boolean) => {
    busyRef.current = next;
    setBusyState(next);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [errorForId, setErrorForId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionFilter, setMentionFilter] = useState("");
  const [mentionIndex, setMentionIndex] = useState(0);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashFilter, setSlashFilter] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [stickBottom, setStickBottom] = useState(true);
  const [currentClientId, setCurrentClientId] = useState<number | null>(null);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  /** What Vimothy is doing until the first words arrive. */
  const [waitingText, setWaitingText] = useState<string | null>(null);
  const [selectionPreview, setSelectionPreview] =
    useState<SelectionContextPreview | null>(null);
  const [selectionChipHidden, setSelectionChipHidden] = useState(false);
  const [messageContexts, setMessageContexts] = useState<
    Record<string, SelectionContextPreview>
  >({});
  const abortRef = useRef<AbortController | null>(null);
  const prevSelectionRef = useRef<SelectionContextPreview | null>(null);
  const selectionChipHiddenRef = useRef(false);
  /** After Esc, keep the `/` menu closed while the caret stays in that token. */
  const slashMenuSuppressedRef = useRef(false);

  const listRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef(0);
  const letGoUntilRef = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const pendingEdit = review.pending;
  const editOutcomes = review.outcomes;

  useEffect(() => {
    const fallback = persistModel ? loadChatModel() : DEFAULT_AI_MODEL;
    setModelState(resolveAiRoomModel(roomId, fallback) as AiModelId);
    const roomTemp = loadAiRoomPrefs(roomId).temperature;
    setTemperatureState(roomTemp ?? DEFAULT_AI_TEMPERATURE);
    setChatModeState(resolveAiChatMode(roomId));
  }, [roomId, persistModel]);

  useEffect(() => {
    if (!roomId) return;
    const onPrefs = (event: Event) => {
      const detail = (event as CustomEvent<{ roomId?: string }>).detail;
      if (detail?.roomId && detail.roomId !== roomId) return;
      const prefs = loadAiRoomPrefs(roomId);
      if (prefs.model) setModelState(prefs.model as AiModelId);
      if (prefs.temperature !== undefined) {
        setTemperatureState(prefs.temperature);
      }
      if (prefs.chatMode) setChatModeState(prefs.chatMode);
    };
    window.addEventListener(AI_ROOM_PREFS_EVENT, onPrefs);
    return () => window.removeEventListener(AI_ROOM_PREFS_EVENT, onPrefs);
  }, [roomId]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!chatReady) {
      setMessages([]);
      setCurrentClientId(null);
      return;
    }
    if (!workspace) return;
    setCurrentClientId(workspace.getClientId());
    return workspace.subscribeChat(setMessages);
  }, [chatReady, workspace]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || !stickBottom || performance.now() < letGoUntilRef.current) return;
    // An empty chat reads from the top; only a conversation sticks to its end.
    el.scrollTop = messages.length > 0 ? el.scrollHeight : 0;
  }, [messages, busy, open, stickBottom, error, streamingText, pendingEdit]);

  /** Live selection chip for Studio when the editor has a non-empty range. */
  useEffect(() => {
    if (!open || !getEditorContext) {
      setSelectionPreview(null);
      return;
    }
    if (!aiFeatureEnabled(shell, "selectionActions")) {
      setSelectionPreview(null);
      return;
    }

    const tick = () => {
      const snap = getEditorContext();
      const next = snap ? selectionContextPreview(snap) : null;
      const prev = prevSelectionRef.current;
      const changed =
        prev?.label !== next?.label || prev?.preview !== next?.preview;
      if (!next || changed) {
        selectionChipHiddenRef.current = false;
      }
      prevSelectionRef.current = next;
      setSelectionPreview(next);
      setSelectionChipHidden(selectionChipHiddenRef.current);
    };

    tick();
    const id = window.setInterval(tick, 350);
    return () => window.clearInterval(id);
  }, [open, getEditorContext, shell]);

  const onListScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Any step up lets go at once, or the next word would pull the list back.
    const up = el.scrollTop < lastScrollTopRef.current && dist > 2;
    lastScrollTopRef.current = el.scrollTop;
    const lettingGo = performance.now() < letGoUntilRef.current;
    setStickBottom(!up && !lettingGo && dist < 48);
  }, []);

  /**
   * Text can arrive between a wheel or finger movement and its scroll event,
   * and following it then would undo the movement. So let go on the movement.
   */
  useEffect(() => {
    const el = listRef.current;
    if (!open || !el) return;
    let fingerY = 0;
    const letGo = () => {
      if (el.scrollTop <= 0) return;
      letGoUntilRef.current = performance.now() + 200;
      setStickBottom(false);
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) letGo();
    };
    const onTouchStart = (event: TouchEvent) => {
      fingerY = event.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY ?? 0;
      if (y > fingerY) letGo();
      fingerY = y;
    };
    const passive = { passive: true };
    el.addEventListener("wheel", onWheel, passive);
    el.addEventListener("touchstart", onTouchStart, passive);
    el.addEventListener("touchmove", onTouchMove, passive);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
    };
  }, [open]);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    letGoUntilRef.current = 0;
    el.scrollTop = el.scrollHeight;
    setStickBottom(true);
  }, []);

  const filteredMentions = useMemo(
    () =>
      AI_MENTION_SUGGESTIONS.filter((s) =>
        s.startsWith(mentionFilter.toLowerCase()),
      ),
    [mentionFilter],
  );

  const filteredSlashCommands = useMemo(() => {
    const pool = mergeSlashCommands(
      SLASH_COMMANDS,
      chromePrefs.customSlashCommands,
    );
    if (aiFeatureEnabled(shell, "slashCommands")) {
      if (!chromePrefs.slashMenu) return [];
      return filterSlashCommands(slashFilter, pool, {
        includeTemplates: aiFeatureEnabled(shell, "templatesGen"),
        includeGrammarReview: aiFeatureEnabled(shell, "grammarReview"),
        includeDerivationCoach: aiFeatureEnabled(shell, "derivationCoach"),
        enabledIds: chromePrefs.enabledSlashCommands,
      });
    }
    // Forge: /derive only (#84) — no mutating slash surface.
    if (aiFeatureEnabled(shell, "derivationCoach")) {
      return filterSlashCommands(
        slashFilter,
        pool.filter((c) => c.derivationCoach),
        { enabledIds: chromePrefs.enabledSlashCommands },
      );
    }
    return [];
  }, [
    shell,
    slashFilter,
    chromePrefs.slashMenu,
    chromePrefs.enabledSlashCommands,
    chromePrefs.customSlashCommands,
  ]);

  const slashCommandsEnabled = useMemo(
    () =>
      (aiFeatureEnabled(shell, "slashCommands") && chromePrefs.slashMenu) ||
      (!aiFeatureEnabled(shell, "slashCommands") &&
        aiFeatureEnabled(shell, "derivationCoach")),
    [shell, chromePrefs.slashMenu],
  );

  const updateComposerMenus = useCallback(
    (value: string, caret: number) => {
      const before = value.slice(0, caret);
      const at = before.match(/(^|[\s])@([a-zA-Z0-9_]*)$/);
      if (at) {
        const nextFilter = at[2] ?? "";
        setMentionOpen(true);
        setMentionFilter((prev) => {
          if (prev !== nextFilter) setMentionIndex(0);
          return nextFilter;
        });
        setSlashOpen(false);
        setSlashFilter("");
        return;
      }

      setMentionOpen(false);
      setMentionFilter("");

      const slashAllowed =
        (aiFeatureEnabled(shell, "slashCommands") && chromePrefs.slashMenu) ||
        (!aiFeatureEnabled(shell, "slashCommands") &&
          aiFeatureEnabled(shell, "derivationCoach"));
      if (!slashAllowed) {
        setSlashOpen(false);
        setSlashFilter("");
        return;
      }

      const slash = before.match(/(^|[\s])\/([a-zA-Z]*)$/);
      if (slash) {
        const nextFilter = slash[2] ?? "";
        if (slashMenuSuppressedRef.current) {
          setSlashOpen(false);
          setSlashFilter(nextFilter);
          return;
        }
        setSlashOpen(true);
        // Only reset highlight when the filter text changes — not on ArrowUp/Down
        // (those fire keyup → onInputChange and used to pin the selection to 0).
        setSlashFilter((prev) => {
          if (prev !== nextFilter) setSlashIndex(0);
          return nextFilter;
        });
      } else {
        slashMenuSuppressedRef.current = false;
        setSlashOpen(false);
        setSlashFilter("");
      }
    },
    [shell, chromePrefs.slashMenu],
  );

  const insertMention = useCallback(
    (tag: string) => {
      const el = inputRef.current;
      const value = input;
      const caret = el?.selectionStart ?? value.length;
      const before = value.slice(0, caret);
      const after = value.slice(caret);
      const replaced = before.replace(/(^|[\s])@[a-zA-Z0-9_]*$/, `$1@${tag} `);
      const next = replaced + after;
      setInput(next);
      setMentionOpen(false);
      requestAnimationFrame(() => {
        const pos = replaced.length;
        el?.setSelectionRange(pos, pos);
        el?.focus();
      });
    },
    [input],
  );

  const insertSuggestion = useCallback((text: string) => {
    setInput(text);
    setMentionOpen(false);
    setSlashOpen(false);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      el?.focus();
      el?.setSelectionRange(text.length, text.length);
    });
  }, []);

  const setModel = useCallback(
    (next: AiModelId) => {
      setModelState(next);
      if (roomId) saveAiRoomPrefs(roomId, { model: next });
      if (persistModel) saveChatModel(next);
    },
    [persistModel, roomId],
  );

  const setTemperature = useCallback(
    (next: number) => {
      setTemperatureState(next);
      if (roomId) saveAiRoomPrefs(roomId, { temperature: next });
    },
    [roomId],
  );

  const setChatMode = useCallback(
    (next: AiChatMode) => {
      setChatModeState(next);
      if (roomId) saveAiRoomPrefs(roomId, { chatMode: next });
    },
    [roomId],
  );

  const cancelAi = useCallback(() => {
    const ac = abortRef.current;
    if (ac) {
      try {
        ac.abort();
      } catch {
        // ignore
      }
      abortRef.current = null;
    }
    setStreamingText(null);
    setError(null);
    setErrorForId(null);
    setBusy(false);
  }, [setBusy]);

  /** One composer follow-up while Vimothy is busy (Enter queues; replaces prior). */
  const queuedSendRef = useRef<{ input: string } | null>(null);
  const [queuedLabel, setQueuedLabel] = useState<string | null>(null);

  // The room or the right to edit it changed: that answer has nowhere to go.
  const askedInRef = useRef(workspace);
  useEffect(() => {
    if (askedInRef.current === workspace) return;
    askedInRef.current = workspace;
    queuedSendRef.current = null;
    setQueuedLabel(null);
    cancelAi();
  }, [workspace, cancelAi]);

  const instructionOverridesRef = useRef<Record<string, string>>({});
  const editSourceOverridesRef = useRef<Record<string, AiEditSource>>({});
  /** Force Edit for one-shot mutating runners (doc pills / selection) while Ask is selected. */
  const chatModeOverridesRef = useRef<Record<string, AiChatMode>>({});
  const [replyTarget, setReplyTarget] = useState<RoomChatMessage | null>(null);

  const clearQueuedSend = useCallback(() => {
    queuedSendRef.current = null;
    setQueuedLabel(null);
  }, []);

  /** Close the `/` menu only — leave typed `/partial` so the user can keep writing. */
  const dismissSlashMenu = useCallback(() => {
    slashMenuSuppressedRef.current = true;
    setSlashOpen(false);
    setSlashFilter("");
  }, []);

  /** Commands this shell understands when they are typed. */
  const slashPool = useMemo(
    () =>
      mergeSlashCommands(
        aiFeatureEnabled(shell, "slashCommands")
          ? SLASH_COMMANDS
          : SLASH_COMMANDS.filter((c) => c.derivationCoach),
        chromePrefs.customSlashCommands,
      ),
    [shell, chromePrefs.customSlashCommands],
  );

  const invokeAi = useCallback(
    async (userMsg: RoomChatMessage) => {
      const ws = workspace;
      if (!ws) return;

      const instruction =
        instructionOverridesRef.current[userMsg.id] ??
        // Asked before a reload, or by someone else: the command still counts.
        buildSlashInstruction(userMsg.text, slashPool) ??
        stripAiMention(userMsg.text);

      if (!instruction) {
        setError(`Add an instruction after @${AI_MENTION_TAG}.`);
        setErrorForId(userMsg.id);
        return;
      }

      if (busyRef.current) {
        setError("AI is busy — cancel it first to run a new request.");
        setErrorForId(userMsg.id);
        return;
      }

      if (
        review.store.getPending() &&
        aiFeatureEnabled(shell, "diffAcceptReject") &&
        review.prefs.applyMode === "confirm"
      ) {
        setError("Accept or reject the pending AI edit first.");
        setErrorForId(userMsg.id);
        return;
      }

      const study = isStudyInstruction(instruction);
      if (study && !ws.getText().trim()) {
        setError("This note is still empty. Write or paste something, then retry.");
        setErrorForId(userMsg.id);
        return;
      }

      setBusy(true);
      setWaitingText(
        parseSlashCommandsInText(userMsg.text, slashPool)[0]?.waiting ?? null,
      );
      setError(null);
      setErrorForId(null);
      setStreamingText(null);
      const beforeSnapshot = ws.getText();
      let unusedEdit: LiveAiEdit | null = null;
      const snap = getEditorContext?.() ?? null;
      const noteText = snap?.text ?? beforeSnapshot;
      const includeSelection = aiFeatureEnabled(shell, "selectionActions");
      const aux = includeSelection
        ? buildAuxiliaryAiContext(noteText)
        : {};
      const packed = packAiChatContext({
        text: noteText,
        caretOffset: snap?.caret.offset,
        selection: snap?.selection,
        surrounding: snap?.surrounding,
        caret: snap?.caret,
        includeSelectionContext: includeSelection,
        includeAuxiliaryContext: includeSelection,
        diagnostics: aux.diagnostics,
        outline: aux.outline,
        citations: aux.citations,
      });
      const usedSelection =
        packed.selection && snap
          ? selectionContextPreview({
              ...snap,
              selection: packed.selection,
            })
          : null;
      if (usedSelection) {
        setMessageContexts((prev) =>
          prev[userMsg.id]
            ? prev
            : { ...prev, [userMsg.id]: usedSelection },
        );
      }
      const ac = new AbortController();
      abortRef.current = ac;

      try {
        const useStream = aiFeatureEnabled(shell, "chatStreaming");
        const history = aiFeatureEnabled(shell, "chatMemory")
          ? buildAiHistoryFromRoomChat(messages, {
              beforeMessageId: userMsg.id,
            })
          : undefined;
        const coach = isDerivationCoachInstruction(instruction);
        const effectiveMode = study
          ? "ask"
          : (chatModeOverridesRef.current[userMsg.id] ?? chatMode);
        delete chatModeOverridesRef.current[userMsg.id];
        const askOnly = !coach && effectiveMode === "ask";
        const planOnly = !coach && effectiveMode === "plan";
        const req = {
          instruction,
          document: packed.document,
          model,
          temperature,
          signal: ac.signal,
          selection: packed.selection,
          surrounding: packed.surrounding,
          caret: packed.caret,
          truncated: packed.truncated,
          diagnostics: packed.diagnostics,
          outline: packed.outline,
          citations: packed.citations,
          ...(history && history.length > 0 ? { history } : {}),
          ...(coach
            ? { mode: "coach" as const }
            : planOnly
              ? { mode: "plan" as const }
              : askOnly
                ? { mode: "ask" as const }
                : {}),
        };
        const { reply: data, turn, live } = await askAboutNote({
          note: ws,
          signal: ac.signal,
          mode: coach ? "coach" : effectiveMode,
          truncated: packed.truncated,
          send: () =>
            useStream
              ? streamAiChat(req, {
                  onToken: (acc) => {
                    if (ac.signal.aborted) return;
                    const cut = earliestEditMarkerIndex(acc);
                    setStreamingText(
                      cut === -1 ? acc : acc.slice(0, cut).trimEnd(),
                    );
                  },
                })
              : postAiChat(req),
        });
        unusedEdit = live;
        if (turn.error) {
          notify.error(`Could not apply AI edit: ${turn.error}`);
        }
        if (turn.skipped > 0) {
          notify.error(
            `This edit is incomplete: ${turn.skipped} of ${turn.hunks?.length} changes did not match the note.`,
          );
        }
        const { proposedAfter } = turn;

        const clientId = ws.getClientId() ?? userMsg.clientId;
        const aiMsg: RoomChatMessage = {
          id: newChatMessageId(),
          clientId,
          authorName: "Vimothy",
          authorColor: "var(--primary)",
          role: "ai",
          text: turn.message,
          mentionAi: false,
          createdAt: Date.now(),
          documentEdit: proposedAfter,
          model: data.model,
          provider: data.provider,
          keySource: data.keySource ?? null,
          usage: data.usage ?? null,
        };
        ws.appendChatMessage(aiMsg);

        if (proposedAfter == null || !live || !aiMayMutateDocument(shell)) {
          // Forge / Q&A only (Forge still gets documentEdit blob for suggest UI).
        } else if (aiFeatureEnabled(shell, "diffAcceptReject")) {
          const source =
            editSourceOverridesRef.current[userMsg.id] ?? "chat";
          unusedEdit = null;
          review.proposeDocumentEdit(
            ws,
            {
              messageId: aiMsg.id,
              before: beforeSnapshot,
              after: proposedAfter,
              source,
              createdAt: Date.now(),
              kind: turn.kind,
              hunks: turn.hunks,
            },
            live,
          );
        } else {
          applyResolvedEdit(ws, live.resolve());
        }
      } catch (err) {
        if (ac.signal.aborted || isAbortError(err)) {
          // Intentional stop — don't surface as a chat/runtime error.
          setError(null);
          setErrorForId(null);
          return;
        }
        const raw = err instanceof Error ? err.message : "Unknown error";
        const modelLabel =
          providerForModel(model).models.find((m) => m.id === model)?.label ??
          model;
        const detail = formatAiError(raw, { model, modelLabel });
        setError(detail);
        setErrorForId(userMsg.id);
        notify.error(detail);
      } finally {
        unusedEdit?.dispose();
        // Stopped, and a newer request is already running: leave its state be.
        if (abortRef.current && abortRef.current !== ac) return;
        abortRef.current = null;
        setStreamingText(null);
        setBusy(false);
        // Drain one queued send after the AI finishes.
        const queued = queuedSendRef.current;
        if (queued) {
          queuedSendRef.current = null;
          setQueuedLabel(null);
          setInput(queued.input);
          // Let state settle then fire automatically.
          requestAnimationFrame(() => {
            sendRef.current?.();
          });
        }
      }
    },
    [workspace, model, temperature, chatMode, shell, review, busy, getEditorContext, messages, slashPool],
  );

  // Stable ref so the drain callback can call send without a stale closure.
  const sendRef = useRef<(() => void) | null>(null);

  const send = useCallback(async () => {
    const ws = workspace;
    if (!ws || ws.readOnly) return;

    // While busy: queue this input (replaces any prior queued send).
    if (busy) {
      const trimmed = input.trim();
      if (!trimmed) return;
      const slashes = parseSlashCommandsInText(trimmed);
      const label =
        slashes.length > 0
          ? slashes.map((s) => `/${s.id}`).join(" ")
          : trimmed.slice(0, 40);
      queuedSendRef.current = { input };
      setQueuedLabel(label);
      setInput("");
      return;
    }

    const trimmed = input.trim();
    if (!trimmed) return;

    const clientId = ws.getClientId();
    if (clientId == null) return;

    const slashes = parseSlashCommandsInText(trimmed, slashPool);

    const text = trimmed;
    let mention = mentionsAi(text);
    let slashInstruction: string | null = null;

    if (slashes.length > 0) {
      // Keep the user's typed text (with inline /commands) as the bubble.
      mention = true;
      slashInstruction = buildSlashInstruction(trimmed, slashPool);
    } else if (replyTarget?.role === "ai" && !mention && trimmed) {
      // Replying to Vimothy continues the AI turn without typing @vimothy.
      mention = true;
    }

    const replyMeta =
      replyTarget != null
        ? {
            id: replyTarget.id,
            authorName:
              replyTarget.role === "ai" ? "Vimothy" : replyTarget.authorName,
            preview: replyTarget.text.replace(/\s+/g, " ").slice(0, 72),
          }
        : null;

    const userMsg: RoomChatMessage = {
      id: newChatMessageId(),
      clientId,
      authorName: user.name,
      authorColor: user.color,
      role: "user",
      text,
      mentionAi: mention,
      createdAt: Date.now(),
      replyTo: replyMeta,
    };

    if (slashes.length > 0 && slashInstruction) {
      instructionOverridesRef.current[userMsg.id] = slashInstruction;
      editSourceOverridesRef.current[userMsg.id] = "slash";
    }

    setInput("");
    setReplyTarget(null);
    setMentionOpen(false);
    setSlashOpen(false);
    setSlashFilter("");
    slashMenuSuppressedRef.current = false;
    setError(null);
    setErrorForId(null);
    setStickBottom(true);
    workspace?.publishTyping(false);
    if (inputRef.current) {
      inputRef.current.style.height = "";
    }
    ws.appendChatMessage(userMsg);

    if (mention) {
      await invokeAi(userMsg);
    }
  }, [
    busy,
    workspace,
    input,
    replyTarget,
    invokeAi,
    user.color,
    user.name,
    slashPool,
  ]);

  // Keep ref in sync so the post-invoke drain can call the latest send.
  useEffect(() => {
    sendRef.current = send;
  });

  /** Programmatic @vimothy turn (#28 / #53 / #63). */
  const runAiInstruction = useCallback(
    async (
      instruction: string,
      opts?: {
        chatText?: string;
        attachment?: SelectionContextPreview;
        source?: AiEditSource;
      },
    ) => {
      const ws = workspace;
      const trimmed = instruction.trim();
      if (!trimmed || busy || !ws || ws.readOnly) return;
      const clientId = ws.getClientId();
      if (clientId == null) return;

      const visible = (opts?.chatText ?? trimmed).trim();
      const text = `@${AI_MENTION_TAG} ${visible}`;
      const userMsg: RoomChatMessage = {
        id: newChatMessageId(),
        clientId,
        authorName: user.name,
        authorColor: user.color,
        role: "user",
        text,
        mentionAi: true,
        createdAt: Date.now(),
      };

      instructionOverridesRef.current[userMsg.id] = trimmed;
      if (opts?.source) {
        editSourceOverridesRef.current[userMsg.id] = opts.source;
      }
      // Explicit rewrite runners always use Edit, even if the chip is Ask.
      if (!isDerivationCoachInstruction(trimmed)) {
        chatModeOverridesRef.current[userMsg.id] = "edit";
      }
      if (opts?.attachment) {
        setMessageContexts((prev) => ({
          ...prev,
          [userMsg.id]: opts.attachment!,
        }));
      }

      setError(null);
      setErrorForId(null);
      setStickBottom(true);
      ws.appendChatMessage(userMsg);
      await invokeAi(userMsg);
    },
    [busy, workspace, invokeAi, user.color, user.name],
  );

  /** Insert `/id` inline at the caret (menu Enter / click). Does not auto-run. */
  const runSlashCommand = useCallback(
    (cmd: SlashCommand) => {
      const slashAllowed =
        aiFeatureEnabled(shell, "slashCommands") ||
        (cmd.derivationCoach &&
          aiFeatureEnabled(shell, "derivationCoach"));
      if (!slashAllowed) return;
      const el = inputRef.current;
      const value = input;
      const caret = el?.selectionStart ?? value.length;
      const { next, caret: nextCaret } = insertSlashCommandToken(
        value,
        caret,
        cmd.id,
      );
      setInput(next);
      slashMenuSuppressedRef.current = false;
      setSlashOpen(false);
      setSlashFilter("");
      requestAnimationFrame(() => {
        const field = inputRef.current;
        field?.focus();
        field?.setSelectionRange(nextCaret, nextCaret);
        updateComposerMenus(next, nextCaret);
      });
    },
    [input, shell, updateComposerMenus],
  );

  const startReply = useCallback((msg: RoomChatMessage) => {
    setReplyTarget(msg);
    setMentionOpen(false);
    setSlashOpen(false);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      el?.focus();
    });
  }, []);

  const clearReply = useCallback(() => {
    setReplyTarget(null);
  }, []);

  const retryAi = useCallback(
    (msg: RoomChatMessage) => {
      if (busy || !msg.mentionAi) return;
      void invokeAi(msg);
    },
    [busy, invokeAi],
  );

  /** Re-run the user @vimothy turn that produced this AI reply (#60). */
  const regenerateAi = useCallback(
    (aiMsg: RoomChatMessage, mode?: AiChatMode) => {
      if (busy || aiMsg.role !== "ai") return;
      const idx = messages.findIndex((m) => m.id === aiMsg.id);
      if (idx < 0) return;
      for (let i = idx - 1; i >= 0; i -= 1) {
        const prev = messages[i];
        if (prev?.role === "user" && prev.mentionAi) {
          if (mode) chatModeOverridesRef.current[prev.id] = mode;
          void invokeAi(prev);
          return;
        }
      }
    },
    [busy, invokeAi, messages],
  );

  /** Drop an edit that no longer fits and ask the same thing about the note now. */
  const askAgainForPending = useCallback(() => {
    const pending = review.store.getPending();
    const aiMsg = messages.find((m) => m.id === pending?.messageId);
    if (busy || !aiMsg) return;
    review.rejectPending();
    regenerateAi(aiMsg, "edit");
  }, [busy, messages, regenerateAi, review]);

  const onInputChange = useCallback(
    (value: string, caret: number) => {
      setInput(value);
      updateComposerMenus(value, caret);
      workspace?.publishTyping(value.trim().length > 0);
    },
    [updateComposerMenus, workspace],
  );

  return {
    workspace,
    readOnly: workspace?.readOnly ?? false,
    shell,
    canMutateViaAi: aiMayMutateDocument(shell),
    useDiffReview: aiFeatureEnabled(shell, "diffAcceptReject"),
    pendingEdit,
    editOutcomes,
    acceptPendingEdit: () => review.acceptPending(),
    rejectPendingEdit: () => {
      review.rejectPending();
    },
    askAgainForPending,
    skipPendingChange: (changeId: string, skip: boolean) =>
      review.store.setSkipped(changeId, skip),
    cancelAi,
    streamingText,
    waitingText,
    selectionPreview:
      selectionPreview && !selectionChipHidden ? selectionPreview : null,
    hideSelectionChip: () => {
      selectionChipHiddenRef.current = true;
      setSelectionChipHidden(true);
    },
    dismissSlashMenu,
    replyTarget,
    startReply,
    clearReply,
    messageContexts,
    model,
    setModel,
    temperature,
    setTemperature,
    chatMode,
    setChatMode,
    input,
    messages,
    busy,
    error,
    errorForId,
    now,
    mentionOpen,
    mentionIndex,
    setMentionIndex,
    setMentionOpen,
    slashOpen,
    slashIndex,
    setSlashIndex,
    setSlashOpen,
    stickBottom,
    currentClientId,
    listRef: listRef as RefObject<HTMLDivElement | null>,
    inputRef: inputRef as RefObject<HTMLTextAreaElement | null>,
    filteredMentions,
    filteredSlashCommands,
    slashCommandsEnabled,
    onListScroll,
    scrollToBottom,
    insertMention,
    runSlashCommand,
    insertSuggestion,
    onInputChange,
    send,
    queuedLabel,
    clearQueuedSend,
    runAiInstruction,
    retryAi,
    regenerateAi: (aiMsg: RoomChatMessage) => regenerateAi(aiMsg),
    defaultMentionTag: AI_MENTION_TAG,
  };
}
