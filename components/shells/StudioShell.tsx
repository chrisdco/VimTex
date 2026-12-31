"use client";

import dynamic from "next/dynamic";
import { PlaySteps } from "@/components/PlaySteps";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { PaneResizeHandle } from "@/components/PaneResizeHandle";
import { ReconnectBanner } from "@/components/ReconnectBanner";
import { RoomExpiryNotice } from "@/components/RoomExpiryNotice";
import { SnippetMenu } from "@/components/SnippetMenu";
import { SidePanel } from "@/components/SidePanel";
import { ViewToggle } from "@/components/ViewToggle";
import { LatexPreview } from "@/components/LatexPreview";
import { StudioMenu } from "@/components/studio/StudioMenu";
import { SketchHost } from "@/components/sketch/SketchHost";
import { NoteImportHost } from "@/components/NoteImportHost";
import { RecallHost } from "@/components/RecallHost";
import { StudioCommandPalette } from "@/components/studio/StudioCommandPalette";
import {
  CommentsPanel,
  NewSheetDialog,
  RoomHistoryPanel,
  RoomSettingsDialog,
  SaveTemplateDialog,
  StudioRoomChat,
  TemplateVariablesDialog,
  VimCheatsheetDialog,
} from "@/components/lazy-dialogs";
import { StudioStatusBar } from "@/components/studio/StudioStatusBar";
import { ShareRoom } from "@/components/ShareRoom";
import { RoomPasswordDialog } from "@/components/RoomPasswordDialog";
import { RoomAutosnapHost } from "@/components/RoomAutosnapHost";
import { TeamLibraryHost } from "@/components/team/TeamLibraryHost";
import { RoomExpiredScreen } from "@/components/RoomExpiredScreen";
import { RoomAccessDenied } from "@/components/RoomAccessDenied";
import { TeamRoomRefused } from "@/components/team/TeamRoomRefused";
import { RoomsNeedTeam } from "@/components/team/RoomsNeedTeam";
import { RoomUnavailableScreen } from "@/components/RoomUnavailableScreen";
import { VtToaster } from "@/components/VtToaster";
import { NamePicker } from "@/components/NamePicker";
import { OnboardingDialog } from "@/components/OnboardingDialog";
import type { StudioAiRunner } from "@/components/studio/studio-room-chat-types";
import { StudioOutlinePanel } from "@/components/studio/StudioOutlinePanel";
import { StudioAiDiffBridge } from "@/components/studio/StudioAiDiffBridge";
import { CommentsHost } from "@/components/comments/CommentsHost";
import { useHasComments } from "@/components/comments/use-has-comments";
import { CommentsIcon } from "@/components/SidePanelRail";
import { SelectionActionBar } from "@/components/editor/SelectionActionBar";
import { StudioDiagnosticsBar } from "@/components/diagnostics/StudioDiagnosticsBar";
import { formatShortcut } from "@/components/ShortcutHint";
import { SafeSvg } from "@/components/SafeSvg";
import type { VimEditorHandle } from "@/components/VimEditor";
import {
  WorkspaceProvider,
  useWorkspaceController,
} from "@/components/workspace/WorkspaceContext";
import { AiReviewProvider } from "@/components/ai/AiReviewProvider";
import { AiPreviewReview } from "@/components/ai/AiPreviewReview";
import { useAiReview } from "@/components/ai/AiReviewProvider";
import { aiFeatureEnabled } from "@/lib/ai-features";
import { findEquationScope } from "@/lib/render-note";
import type { SelectionAiAction } from "@/lib/selection-ai-actions";
import { useAiChromePrefs } from "@/lib/use-ai-chrome-prefs";
import { useStudioExperience } from "@/lib/use-studio-experience";
import { useStudioColorTheme } from "@/lib/use-studio-color-theme";
import { useReadingWidth } from "@/lib/reading-width-prefs";
import {
  createCollabUser,
  createRoomId,
  loadDisplayName,
  readRoomFromLocation,
  saveDisplayName,
  writeRoomToLocation,
} from "@/lib/collab";
import {
  hydrateRoomCapabilities,
  mintEditCapabilityForNewRoom,
  RoomsNeedTeamError,
} from "@/lib/room-auth";
import { useEditorMayFocus } from "@/lib/use-editor-may-focus";
import { useRoomGate } from "@/lib/use-room-gate";
import {
  DEFAULT_EDITOR_MODE,
  isTouchOnlyDevice,
  loadEditorMode,
  saveEditorMode,
  type EditorMode,
} from "@/lib/editor-mode";
import { loadOnboardingSeen, saveOnboardingSeen } from "@/lib/onboarding";
import { loadViewMode, saveViewMode } from "@/lib/storage";
import { loadRelativeLineNumbers, saveRelativeLineNumbers } from "@/lib/editor-settings";
import { useStudioSplitLayout } from "@/lib/use-studio-split-layout";
import { usePaneLayout } from "@/lib/use-pane-layout";
import { openPreferences, runCommentAction } from "@/lib/ui-events";
import { STARTER_NOTE } from "@/lib/starter-content";
import {
  buildTemplateDefaults,
  extractTemplateVariables,
  fillTemplateVariables,
  getTemplateById,
  makeTemplateId,
  saveCustomTemplate,
  type SessionTemplate,
} from "@/lib/templates";
import { useRecentRoomsTracker } from "@/lib/use-recent-rooms-tracker";
import { takeStartNote } from "@/lib/room-library-storage";
import { useRoomLibraryTracker } from "@/lib/use-room-library-tracker";
import { useShellShortcuts } from "@/lib/use-shell-shortcuts";
import type { UiVariant } from "@/lib/ui-variant";
import type {
  CollabStatus,
  CollabUser,
  NewRoomOptions,
  PeerInfo,
  ViewMode,
  VimMode,
} from "@/lib/types";

const LiveFollow = dynamic(
  () => import("@/components/live/LiveFollow").then((m) => m.LiveFollow),
  { ssr: false },
);

const VimEditor = dynamic(
  () => import("@/components/VimEditor").then((m) => m.VimEditor),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center px-4 font-mono text-xs uppercase tracking-[1.2px] text-mute sm:px-5">
        Connecting room…
      </div>
    ),
  },
);

const EnhancedNoteBloom = dynamic(
  () =>
    import("@/components/studio/enhanced/EnhancedNoteBloom").then((m) => ({
      default: m.EnhancedNoteBloom,
    })),
  { ssr: false },
);

const EnhancedStudioDock = dynamic(
  () =>
    import("@/components/studio/enhanced/EnhancedStudioDock").then((m) => ({
      default: m.EnhancedStudioDock,
    })),
  { ssr: false },
);

type StudioShellProps = {
  uiVariant: UiVariant;
  onUiVariantChange: (variant: UiVariant) => void;
};

export function StudioShell({
  uiVariant,
  onUiVariantChange,
}: StudioShellProps) {
  const [note, setNote] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [editorMode, setEditorMode] = useState<EditorMode>(DEFAULT_EDITOR_MODE);
  const [vimMode, setVimMode] = useState<VimMode>("normal");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [collabStatus, setCollabStatus] =
    useState<CollabStatus>("connecting");
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [user, setUser] = useState<CollabUser | null>(null);
  /** Set while a new room could not be made; tries again. */
  const [needsTeam, setNeedsTeam] = useState(false);
  const [retryNewRoom, setRetryNewRoom] = useState<
    (() => Promise<void>) | null
  >(null);
  const [needsName, setNeedsName] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [rightPanelView, setRightPanelView] = useState<
    "chat" | "history" | "comments" | null
  >(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  /** First visit in Vim mode: the name step also carries the welcome tips. */
  const [welcomeOnJoin, setWelcomeOnJoin] = useState(false);
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [templatePending, setTemplatePending] =
    useState<SessionTemplate | null>(null);
  const [templateDefaults, setTemplateDefaults] = useState<
    Record<string, string>
  >({});
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [sheetPickerOpen, setSheetPickerOpen] = useState(false);
  const [seed, setSeed] = useState<string | null>(STARTER_NOTE);
  const [relativeLineNumbers, setRelativeLineNumbers] = useState(true);
  const [viewToken, setViewToken] = useState<string | null>(null);
  const [editSecret, setEditSecret] = useState<string | null>(null);
  /** The team this room is opened through, if any. */
  const [teamId, setTeamId] = useState<string | null>(null);
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
  const [hasSelectionRange, setHasSelectionRange] = useState(false);
  const [hasEquationScope, setHasEquationScope] = useState(false);
  const [selectionAnchor, setSelectionAnchor] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const editorRef = useRef<VimEditorHandle>(null);
  const aiRunnerRef = useRef<StudioAiRunner | null>(null);
  const { isEnhanced } = useStudioExperience();
  const { theme: colorTheme, appearance, setAppearance } = useStudioColorTheme();

  useEffect(() => {
    let cancelled = false;
    const existing = readRoomFromLocation();
    const room = existing ?? createRoomId();
    const createdHere = !existing;
    const caps = createdHere
      ? { editSecret: null, viewToken: null, teamId: null }
      : hydrateRoomCapabilities(room);
    // A room we failed to make must not get an address: reloading would open it.
    if (existing) setRoomId(room);
    setViewToken(caps.viewToken);
    setTeamId(caps.teamId);
    // An edit link means the room exists. If its note is empty, someone
    // cleared it, so a joiner must not type the starter note into it.
    // The exception is a room just created on /rooms, which brings its template.
    if (caps.editSecret || caps.teamId) setSeed(takeStartNote(room));

    const finish = (edit: string | null) => {
      if (cancelled) return;
      setEditSecret(edit);
      const storedMode = loadViewMode();
      if (storedMode != null) setViewMode(storedMode);

      const mode = loadEditorMode();
      setEditorMode(mode);

      const storedName = loadDisplayName();
      if (storedName) {
        setUser(createCollabUser({ name: storedName }));
        setNeedsName(false);
      } else if (mode === "standard" && (isTouchOnlyDevice() || loadOnboardingSeen())) {
        setUser(createCollabUser());
        setNeedsName(false);
        if (!loadOnboardingSeen()) setOnboardingOpen(true);
      } else {
        setUser(createCollabUser());
        setNeedsName(true);
        setWelcomeOnJoin(!loadOnboardingSeen());
      }
      setRelativeLineNumbers(loadRelativeLineNumbers());
      setHydrated(true);
    };

    if (caps.viewToken) {
      writeRoomToLocation(room, { viewToken: caps.viewToken, clearEditSecret: true });
      finish(null);
    } else if (createdHere) {
      // Creator path: mint edit into the URL. Do not mint when opening an
      // existing bare ?room= (strip-view must stay denied).
      const makeRoom = async () => {
        try {
          const { edit } = await mintEditCapabilityForNewRoom(room);
          if (cancelled) return;
          setRoomId(room);
          setRetryNewRoom(null);
          finish(edit);
        } catch (err) {
          if (cancelled) return;
          if (err instanceof RoomsNeedTeamError) setNeedsTeam(true);
          else setRetryNewRoom(() => makeRoom);
        }
      };
      void makeRoom();
    } else {
      writeRoomToLocation(room, {
        ...(caps.editSecret
          ? { editSecret: caps.editSecret }
          : { clearEditSecret: true }),
        clearViewToken: true,
        teamId: caps.teamId,
      });
      finish(caps.editSecret);
    }

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveRelativeLineNumbers(relativeLineNumbers);
  }, [relativeLineNumbers, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    saveViewMode(viewMode);
  }, [viewMode, hydrated]);

  const handleEditorMode = useCallback((mode: EditorMode) => {
    saveEditorMode(mode);
    setEditorMode(mode);
    if (mode === "standard") {
      setNeedsName(false);
      setEditingName(false);
    }
    requestAnimationFrame(() => editorRef.current?.focus());
  }, []);

  const handleViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    requestAnimationFrame(() => editorRef.current?.focus());
  }, []);

  const handleNameSubmit = useCallback((name: string) => {
    const firstJoin = needsName;
    saveDisplayName(name);
    setUser((prev) =>
      prev
        ? { ...prev, name }
        : createCollabUser({ name }),
    );
    setNeedsName(false);
    setEditingName(false);
    if (firstJoin && welcomeOnJoin) {
      // The tips were shown in the name step, so don't open a second dialog.
      saveOnboardingSeen();
      setWelcomeOnJoin(false);
      requestAnimationFrame(() => editorRef.current?.focus());
    } else if (firstJoin && !loadOnboardingSeen()) {
      setOnboardingOpen(true);
    } else {
      requestAnimationFrame(() => editorRef.current?.focus());
    }
  }, [needsName, welcomeOnJoin]);

  const closeOnboarding = useCallback(() => {
    saveOnboardingSeen();
    setOnboardingOpen(false);
    requestAnimationFrame(() => editorRef.current?.focus());
  }, []);

  const openNameEdit = useCallback(() => {
    setEditingName(true);
  }, []);

  const startRoomWithContent = useCallback(
    (content: string, roomIdOverride?: string) => {
      const room = roomIdOverride ?? createRoomId();
      const createdHere = !roomIdOverride;
      setRoomId(room);
      setViewToken(null);
      setTeamId(null);
      setNote("");
      // Reopening a recent room must not seed starter content into an empty
      // (or GC'd) server doc — only brand-new rooms get a template/starter.
      setSeed(createdHere ? content || STARTER_NOTE : content || null);
      setRightPanelView(null);
      setCollabStatus("connecting");
      setPeers([]);
      setVimMode("normal");
      if (createdHere) {
        writeRoomToLocation(room, {
          clearViewToken: true,
          clearEditSecret: true,
        });
        setEditSecret(null);
        void mintEditCapabilityForNewRoom(room)
          .then(({ edit }) => setEditSecret(edit))
          .catch((err) => {
            setEditSecret(null);
            if (err instanceof RoomsNeedTeamError) setNeedsTeam(true);
          });
      } else {
        const access = hydrateRoomCapabilities(room);
        writeRoomToLocation(room, {
          ...(access.editSecret
            ? { editSecret: access.editSecret, clearViewToken: true }
            : access.viewToken
              ? { viewToken: access.viewToken, clearEditSecret: true }
              : { clearEditSecret: true, clearViewToken: true }),
          teamId: access.teamId,
        });
        setEditSecret(access.editSecret);
        setViewToken(access.viewToken);
        setTeamId(access.teamId);
      }
      requestAnimationFrame(() => editorRef.current?.focus());
    },
    [],
  );

  const handleNewRoom = useCallback(
    (opts?: NewRoomOptions) => {
      const template = opts?.templateId
        ? getTemplateById(opts.templateId)
        : undefined;
      const variables = template
        ? extractTemplateVariables(template.content)
        : [];
      if (template && variables.length > 0) {
        setTemplateDefaults(buildTemplateDefaults(variables, user?.name));
        setTemplatePending(template);
        return;
      }
      startRoomWithContent(template?.content ?? "", opts?.roomId);
    },
    [user?.name, startRoomWithContent],
  );

  const handleTemplateSubmit = useCallback(
    (values: Record<string, string>) => {
      if (!templatePending) return;
      startRoomWithContent(fillTemplateVariables(templatePending.content, values));
      setTemplatePending(null);
    },
    [templatePending, startRoomWithContent],
  );

  const handleSaveTemplate = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      saveCustomTemplate({
        id: makeTemplateId(trimmed),
        label: trimmed,
        hint: "Custom",
        content: note,
      });
      setSaveTemplateOpen(false);
    },
    [note],
  );

  const handleSheetSelect = useCallback(
    (templateId: string) => {
      setSheetPickerOpen(false);
      handleNewRoom({ templateId });
    },
    [handleNewRoom],
  );

  const { recentRooms, clear: clearTrackedRecentRooms } =
    useRecentRoomsTracker(roomId);

  const chatOpen = rightPanelView === "chat";
  const historyOpen = rightPanelView === "history";
  const commentsOpen = rightPanelView === "comments";
  const rightPanelOpen = rightPanelView !== null;

  const closeRightPanel = useCallback(() => {
    setRightPanelView(null);
  }, []);

  const openChatPanel = useCallback(() => {
    setRightPanelView("chat");
  }, []);

  const openHistoryPanel = useCallback(() => {
    setRightPanelView("history");
  }, []);

  const openCommentsPanel = useCallback(() => {
    setRightPanelView("comments");
  }, []);

  const toggleComments = useCallback(() => {
    setRightPanelView((view) => (view === "comments" ? null : "comments"));
  }, []);

  const toggleChat = useCallback(() => {
    setRightPanelView((view) => (view === "chat" ? null : "chat"));
  }, []);

  const toggleHistory = useCallback(() => {
    setRightPanelView((view) => (view === "history" ? null : "history"));
  }, []);

  useShellShortcuts({
    onTogglePalette: useCallback(() => setPaletteOpen((v) => !v), []),
    onToggleCheatsheet: useCallback(() => setCheatsheetOpen((v) => !v), []),
    onToggleChat: toggleChat,
    onToggleViewMode: useCallback(() => {
      setViewMode((prev) => (prev === "split" ? "realtime" : "split"));
    }, []),
    onToggleAppearance: useCallback(() => {
      setAppearance(appearance === "dark" ? "light" : "dark");
    }, [appearance, setAppearance]),
  });

  const isSplit = viewMode === "split";
  const nameReady = hydrated && !!roomId && !!user && !needsName;
  const gate = useRoomGate(roomId, nameReady, {
    editSecret,
    viewToken,
    teamId,
  });
  useRoomLibraryTracker(roomId, note, gate.meta);
  const ready =
    nameReady &&
    gate.checked &&
    !gate.unavailable &&
    !gate.refused &&
    !gate.expired &&
    !gate.needsPassword &&
    !gate.needsShareLink &&
    !gate.noSuchRoom;
  const editorMayFocus = useEditorMayFocus(ready, roomId, editorMode);
  const namePickerOpen = needsName || editingName;

  const workspace = useWorkspaceController({
    enabled: ready,
    roomId,
    user,
    collaborationEnabled: true,
    viewToken,
    editSecret: viewToken ? null : editSecret,
    authToken: gate.authToken,
    pass: gate.pass,
    onLocked: () => void gate.refreshMeta(),
    emptyRoomSeed: seed,
    onTextChange: setNote,
    onCollabStatus: setCollabStatus,
    onPeersChange: setPeers,
  });

  const selfClientId = workspace?.getClientId() ?? null;
  const readOnly = Boolean(viewToken) || gate.pass?.access === "view";
  const showComments = useHasComments(workspace) || commentsOpen;
  const { prefs: chromePrefs } = useAiChromePrefs();
  const readingWidth = useReadingWidth();

  const { layout: paneLayout, resizePane, resizeMobileBottom, resetPane } =
    usePaneLayout({
      open: {
        left: outlineOpen && aiFeatureEnabled("studio", "outlineTodo"),
        right: rightPanelOpen,
      },
    });
  const {
    layout: splitLayout,
    resizePreviewWidth,
    resizePreviewMobileHeight,
    resetPreviewWidth,
    resetPreviewMobileHeight,
  } = useStudioSplitLayout(isSplit);

  const previewPaneStyle = {
    "--studio-preview-width": `${splitLayout.previewWidth}px`,
    "--studio-preview-mobile-height": `${splitLayout.previewMobileHeight}px`,
  } as CSSProperties;

  if (needsTeam) return <RoomsNeedTeam />;
  if (retryNewRoom) return <RoomUnavailableScreen onRetry={retryNewRoom} />;

  if (gate.unavailable) {
    return (
      <RoomUnavailableScreen
        roomId={roomId}
        message={gate.unavailableError}
        onRetry={gate.refreshMeta}
      />
    );
  }

  if (gate.expired) {
    return <RoomExpiredScreen roomId={roomId} expiresAt={gate.meta?.expiresAt} />;
  }

  if (gate.refused && roomId) {
    return (
      <TeamRoomRefused
        roomId={roomId}
        teamId={gate.refused.teamId}
        reason={gate.refused.reason}
        onRetry={() => void gate.refreshMeta()}
      />
    );
  }

  if (gate.noSuchRoom && roomId) {
    return <RoomAccessDenied roomId={roomId} noSuchRoom />;
  }

  if (gate.needsShareLink && roomId) {
    return <RoomAccessDenied roomId={roomId} />;
  }

  return (
    <WorkspaceProvider value={workspace}>
    <AiReviewProvider>
    <NoteImportHost />
    <TeamLibraryHost teamId={teamId} note={note} />
    <RoomAutosnapHost
      roomId={roomId}
      readOnly={readOnly}
      auth={{
        editSecret,
        viewToken,
        authToken: gate.authToken,
      }}
    />
    <StudioAiDiffBridge editorRef={editorRef} />
    <CommentsHost panelOpen={commentsOpen} onOpenPanel={openCommentsPanel} />
    <div
      className="app-shell ui-studio flex h-dvh flex-col text-ink"
      data-vt-theme={colorTheme}
      data-vt-appearance={appearance}
    >      <header className="flex min-h-[var(--header-h)] shrink-0 flex-col gap-2 border-b border-hairline px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4 sm:py-0">
        <div className="flex min-w-0 items-center justify-between gap-3 sm:justify-start sm:gap-4">
          <span className="vt-brand text-ink">VimTex</span>
          {/* Phones only: wider screens show the mode in the footer. */}
          <span className="vt-caption text-mute sm:hidden">
            {editorMode === "standard" ? "STANDARD" : vimModeLabel(vimMode)}
          </span>
        </div>
        <div
          className="vt-toolbar sm:justify-end"
          role="toolbar"
          aria-label="Workspace tools"
        >
          {roomId ? (
            isEnhanced ? (
              readOnly ? (
                <span
                  className="vt-pill vt-pill--ghost text-xs text-mute"
                  title={
                    teamId
                      ? "Your team lets you read this room"
                      : "You opened a view-only link"
                  }
                >
                  View only
                </span>
              ) : null
            ) : (
              <ShareRoom
                roomId={roomId}
                teamId={teamId}
                note={note}
                variant="studio"
                readOnly={readOnly}
                onEditSecret={setEditSecret}
                onOpenSettings={
                  readOnly ? undefined : () => setRoomSettingsOpen(true)
                }
              />
            )
          ) : null}
          {isEnhanced ? (
            <EnhancedNoteBloom note={note} disabled={!ready} />
          ) : null}
          {!isEnhanced && aiFeatureEnabled("studio", "outlineTodo") ? (
            <button
              type="button"
              aria-pressed={outlineOpen}
              aria-label={outlineOpen ? "Close outline" : "Open outline"}
              title={outlineOpen ? "Close outline" : "Document outline"}
              disabled={!ready}
              onClick={() => setOutlineOpen((v) => !v)}
              className={
                outlineOpen
                  ? "vt-pill vt-pill--solid vt-pill--icon"
                  : "vt-pill vt-pill--ghost vt-pill--icon"
              }
            >
              <OutlineIcon />
            </button>
          ) : null}
          {!isEnhanced ? (
            <button
              type="button"
              aria-pressed={historyOpen}
              aria-label={historyOpen ? "Close version history" : "Open version history"}
              title={historyOpen ? "Close version history" : "Version history"}
              disabled={!ready || !roomId}
              onClick={toggleHistory}
              className={
                historyOpen
                  ? "vt-pill vt-pill--solid vt-pill--icon"
                  : "vt-pill vt-pill--ghost vt-pill--icon"
              }
            >
              <HistoryIcon />
            </button>
          ) : null}
          {!isEnhanced && showComments ? (
            <button
              type="button"
              aria-pressed={commentsOpen}
              aria-label={commentsOpen ? "Close comments" : "Open comments"}
              title={commentsOpen ? "Close comments" : "Comments"}
              disabled={!ready}
              onClick={toggleComments}
              className={
                commentsOpen
                  ? "vt-pill vt-pill--solid vt-pill--icon"
                  : "vt-pill vt-pill--ghost vt-pill--icon"
              }
            >
              <CommentsIcon size={15} />
            </button>
          ) : null}
          {!isEnhanced ? (
            <button
              type="button"
              aria-pressed={chatOpen}
              aria-label={chatOpen ? "Close chat" : "Open chat"}
              title={
                chatOpen
                  ? `Close chat (${formatShortcut({ mod: true, shift: true, key: "C" })})`
                  : `Room chat (${formatShortcut({ mod: true, shift: true, key: "C" })})`
              }
              disabled={!ready}
              onClick={toggleChat}
              className={
                chatOpen
                  ? "vt-pill vt-pill--solid vt-pill--icon"
                  : "vt-pill vt-pill--ghost vt-pill--icon"
              }
            >
              <ChatIcon />
            </button>
          ) : null}
          <ViewToggle value={viewMode} onChange={handleViewMode} />
          <SnippetMenu
            disabled={!ready}
            triggerClassName="vt-pill vt-pill--ghost gap-1.5"
            labelClassName="hidden sm:inline"
            onInsert={(snippet) =>
              editorRef.current?.insertSnippet(snippet.snippet)
            }
          />
          <StudioMenu
            note={note}
            disabled={!ready}
            editorMode={editorMode}
            onEditorModeChange={handleEditorMode}
            uiVariant={uiVariant}
            onUiVariantChange={onUiVariantChange}
            onNewRoom={handleNewRoom}
            onOpenSheetPicker={() => setSheetPickerOpen(true)}
            recentRooms={recentRooms}
            onClearRecentRooms={clearTrackedRecentRooms}
            relativeLineNumbers={relativeLineNumbers}
            onRelativeLineNumbersChange={setRelativeLineNumbers}
            compactTransfer={isEnhanced}
          />
        </div>
      </header>

      <ReconnectBanner status={collabStatus} />
      <LiveFollow />
      <RoomExpiryNotice
        roomId={roomId}
        meta={gate.meta}
        onExtend={readOnly ? undefined : () => setRoomSettingsOpen(true)}
      />

      <div
        // Enhanced floats a dock over the workspace; CSS reserves room for it.
        data-studio-dock={isEnhanced ? "" : undefined}
        // Phones show chat/history in place of the preview, not as a third stack.
        data-side-open={rightPanelOpen ? "" : undefined}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-clip md:flex-row"
      >
        {aiFeatureEnabled("studio", "outlineTodo") ? (
          <SidePanel
            side="left"
            open={outlineOpen}
            width={paneLayout.left}
            ariaLabel="Document outline"
            surfaceClassName="vt-outline-pane"
            onResize={(delta) => resizePane("left", delta)}
            onReset={() => resetPane("left")}
          >
            <StudioOutlinePanel
              note={note}
              onClose={() => setOutlineOpen(false)}
              onJumpToLine={(line) => editorRef.current?.jumpToLine(line)}
            />
          </SidePanel>
        ) : null}

        <main
          className={
            isSplit
              ? "flex min-h-0 min-w-0 flex-1 flex-col md:flex-row"
              : "min-h-0 min-w-0 flex-1"
          }
        >
          <section
            className={
              isSplit
                ? "vt-studio-editor-pane relative flex min-h-0 min-w-0 flex-1 flex-col border-b border-hairline md:border-b-0 md:border-r"
                : "relative flex h-full min-h-0 flex-col"
            }
          >
            <div className="relative min-h-0 min-w-0 flex-1">
              {ready && roomId && user ? (
                <VimEditor
                  key={`${roomId}-${editorMode}`}
                  ref={editorRef}
                  vimEnabled={editorMode === "vim"}
                  mayTakeFocus={editorMayFocus}
                  inlineMath={viewMode === "realtime"}
                  readingWidth={readingWidth && viewMode === "realtime"}
                  relativeLineNumbers={relativeLineNumbers && editorMode === "vim"}
                  showPlaceholder={false}
                ghostText={
                  !readOnly &&
                  aiFeatureEnabled("studio", "ghostText") &&
                  chromePrefs.ghostText
                }
                citeComplete={
                  !readOnly && aiFeatureEnabled("studio", "citeComplete")
                }
                aiDiff={
                  !readOnly && aiFeatureEnabled("studio", "diffAcceptReject")
                }
                onVimModeChange={setVimMode}
                  onSelectionRangeChange={({ hasRange, hasEquation, anchor }) => {
                    setHasSelectionRange(hasRange);
                    setHasEquationScope(hasEquation);
                    setSelectionAnchor(anchor);
                  }}
                />
              ) : (
                <div className="flex h-full items-center px-4 font-mono text-xs uppercase tracking-[1.2px] text-mute sm:px-5">
                  {namePickerOpen ? "Enter a display name…" : "Preparing room…"}
                </div>
              )}
              {aiFeatureEnabled("studio", "selectionActions") &&
              !readOnly &&
              ready ? (
                <SelectionActionBar
                  visible={
                    hasSelectionRange ||
                    (aiFeatureEnabled("studio", "equationScopedAi") &&
                      hasEquationScope)
                  }
                  equationScoped={
                    aiFeatureEnabled("studio", "equationScopedAi") &&
                    hasEquationScope
                  }
                  showCoach={aiFeatureEnabled("studio", "derivationCoach")}
                  anchor={selectionAnchor}
                  onComment={() => runCommentAction({ type: "add" })}
                  onAction={(action: SelectionAiAction) => {
                    const ctx = editorRef.current?.getEditorContext();
                    if (
                      aiFeatureEnabled("studio", "equationScopedAi") &&
                      (action.preferEquationScope || !ctx?.selection) &&
                      ctx
                    ) {
                      const scope = findEquationScope(
                        ctx.text,
                        ctx.selectionFrom,
                        ctx.selectionTo,
                      );
                      if (scope) {
                        editorRef.current?.selectRange(scope.from, scope.to);
                      }
                    }
                    openChatPanel();
                    // Let CM selection settle before packing AI context.
                    requestAnimationFrame(() => {
                      void aiRunnerRef.current?.runInstruction(
                        action.instruction,
                        {
                          // Short bubble label; full prompt stays in overrides.
                          chatText: action.label,
                          source: "selection",
                        },
                      );
                    });
                  }}
                />
              ) : null}
            </div>
            {ready && !readOnly ? (
              <StudioDiagnosticsBar
                note={note}
                canExplain={aiFeatureEnabled("studio", "diagnosticsExplain")}
                canFix={aiFeatureEnabled("studio", "diagnosticsFix")}
                onRun={(request) => {
                  openChatPanel();
                  void aiRunnerRef.current?.runInstruction(request.instruction, {
                    chatText: request.chatText,
                    attachment: request.attachment,
                    source: "diagnostics",
                  });
                }}
              />
            ) : null}
          </section>

          {isSplit ? (
            <>
              <PaneResizeHandle
                orientation="horizontal"
                label="Resize preview panel height"
                className="vt-studio-preview-handle md:hidden"
                onResize={(delta) => resizePreviewMobileHeight(-delta)}
                onReset={resetPreviewMobileHeight}
              />
              <PaneResizeHandle
                orientation="vertical"
                label="Resize preview panel"
                className="hidden md:flex"
                onResize={(delta) => resizePreviewWidth(-delta)}
                onReset={resetPreviewWidth}
              />
              <section
                className="vt-studio-preview-pane min-h-0 bg-transparent"
                style={previewPaneStyle}
              >
                <StudioPreviewPane note={note} />
              </section>
            </>
          ) : null}
        </main>

        {user ? (
          <SidePanel
            side="right"
            open={rightPanelOpen}
            keepMounted
            width={paneLayout.right}
            mobileHeight={paneLayout.mobileBottomHeight}
            ariaLabel={
              historyOpen
                ? "Version history"
                : commentsOpen
                  ? "Comments"
                  : "Room chat"
            }
            surfaceClassName="vt-chat-panel"
            onResize={(delta) => resizePane("right", delta)}
            onResizeMobile={(delta) => resizeMobileBottom(delta)}
            onReset={() => resetPane("right")}
            onResetMobile={() => resetPane("mobileBottomHeight")}
          >
            {rightPanelOpen && rightPanelView && roomId ? (
              <div
                key={rightPanelView}
                className="vt-right-panel-content flex h-full min-h-0 min-w-0 flex-col overflow-x-clip"
              >
                {rightPanelView === "history" ? (
                  <RoomHistoryPanel
                    roomId={roomId}
                    readOnly={readOnly}
                    byViewLink={readOnly && !gate.pass}
                    onClose={closeRightPanel}
                    auth={{
                      editSecret,
                      viewToken,
                      authToken: gate.authToken,
                    }}
                  />
                ) : rightPanelView === "comments" ? (
                  <CommentsPanel
                    userName={user.name}
                    peers={peers}
                    selfClientId={selfClientId}
                    onClose={closeRightPanel}
                  />
                ) : (
                  <StudioRoomChat
                    open
                    embedded
                    onClose={closeRightPanel}
                    peers={peers}
                    selfClientId={selfClientId}
                    user={user}
                    chatReady={ready}
                    getEditorContext={() =>
                      editorRef.current?.getEditorContext() ?? null
                    }
                    aiRunnerRef={aiRunnerRef}
                  />
                )}
              </div>
            ) : null}
          </SidePanel>
        ) : null}

        {isEnhanced ? (
          <EnhancedStudioDock
            ready={ready}
            roomId={roomId}
            teamId={teamId}
            note={note}
            readOnly={readOnly}
            outlineOpen={outlineOpen}
            historyOpen={historyOpen}
            chatOpen={chatOpen}
            commentsOpen={showComments ? commentsOpen : null}
            onToggleOutline={() => setOutlineOpen((v) => !v)}
            onToggleHistory={toggleHistory}
            onToggleChat={toggleChat}
            onToggleComments={toggleComments}
            onEditSecret={setEditSecret}
            onSavedSettings={gate.applyMeta}
          />
        ) : null}
      </div>

      <StudioStatusBar
        vimMode={editorMode === "standard" ? "standard" : vimMode}
        collabStatus={collabStatus}
        peers={peers}
        selfClientId={selfClientId}
        userName={user?.name ?? "…"}
        onEditName={user ? openNameEdit : undefined}
        onOpenCheatsheet={() => setCheatsheetOpen(true)}
      />

      <NamePicker
        open={namePickerOpen}
        initialName={needsName ? "" : (user?.name ?? "")}
        onSubmit={handleNameSubmit}
        allowSkip={editingName && !needsName}
        welcome={needsName && welcomeOnJoin ? { editorMode } : null}
        onCancel={
          editingName && !needsName
            ? () => setEditingName(false)
            : undefined
        }
      />

      <OnboardingDialog
        open={onboardingOpen}
        onClose={closeOnboarding}
        editorMode={editorMode}
      />
      <SketchHost />
      <RecallHost />
      <VimCheatsheetDialog
        open={cheatsheetOpen}
        onClose={() => setCheatsheetOpen(false)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
      />
      <PlaySteps note={note} />
      <StudioCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        roomId={roomId}
        note={note}
        viewMode={viewMode}
        editorMode={editorMode}
        uiVariant={uiVariant}
        chatOpen={chatOpen}
        outlineOpen={outlineOpen}
        onNewRoom={handleNewRoom}
        onOpenSheetPicker={() => setSheetPickerOpen(true)}
        onViewModeChange={handleViewMode}
        onEditorModeChange={handleEditorMode}
        onUiVariantChange={onUiVariantChange}
        onToggleChat={toggleChat}
        onToggleOutline={() => setOutlineOpen((v) => !v)}
        onOpenCheatsheet={() => setCheatsheetOpen(true)}
        onOpenPreferences={() => openPreferences()}
        onOpenOnboarding={() => setOnboardingOpen(true)}
        onSaveAsTemplate={() => setSaveTemplateOpen(true)}
      />
      <TemplateVariablesDialog
        open={templatePending !== null}
        template={templatePending}
        defaults={templateDefaults}
        onClose={() => setTemplatePending(null)}
        onSubmit={handleTemplateSubmit}
      />
      <SaveTemplateDialog
        open={saveTemplateOpen}
        defaultName="My template"
        onClose={() => setSaveTemplateOpen(false)}
        onSave={handleSaveTemplate}
      />
      <NewSheetDialog
        open={sheetPickerOpen}
        onClose={() => setSheetPickerOpen(false)}
        onSelect={handleSheetSelect}
      />
      {gate.needsPassword && roomId ? (
        <RoomPasswordDialog
          roomId={roomId}
          busy={gate.unlocking}
          error={gate.unlockError}
          onSubmit={(password) => void gate.unlock(password)}
        />
      ) : null}
      {roomId ? (
        <RoomSettingsDialog
          open={roomSettingsOpen}
          roomId={roomId}
          onClose={() => setRoomSettingsOpen(false)}
          onSaved={gate.applyMeta}
        />
      ) : null}
      <VtToaster />
    </div>
    </AiReviewProvider>
    </WorkspaceProvider>
  );
}

function StudioPreviewPane({ note }: { note: string }) {
  const review = useAiReview();
  if (review.prefs.showInPreview && review.pending) {
    return (
      <AiPreviewReview
        before={review.pending.before}
        after={review.pending.after}
      />
    );
  }
  return <LatexPreview note={note} />;
}

function vimModeLabel(mode: VimMode): string {
  const m = mode.toLowerCase();
  if (m.startsWith("vis")) return "VISUAL";
  if (m.startsWith("ins")) return "INSERT";
  if (m.startsWith("rep")) return "REPLACE";
  return "NORMAL";
}

function HistoryIcon() {
  return (
    <SafeSvg
      width={15}
      height={15}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      className="shrink-0"
    >
      <path
        d="M8 3.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M8 5.5V8l2 1.25M5.5 3 4 2"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SafeSvg>
  );
}

function ChatIcon() {
  return (
    <SafeSvg
      width={15}
      height={15}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      className="shrink-0"
    >
      <path
        d="M3.5 3.5h9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H7l-2.5 2v-2h-1a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </SafeSvg>
  );
}

function OutlineIcon() {
  return (
    <SafeSvg
      width={15}
      height={15}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      className="shrink-0"
    >
      <path
        d="M3 4h10M3 8h7M3 12h8"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </SafeSvg>
  );
}
