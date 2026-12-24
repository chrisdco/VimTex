import { exportAsMd, exportAsPdf, exportAsTex } from "./export";
import { copyVimtexSourceToClipboard } from "./copy-note";
import {
  openNoteImport,
  openRecall,
  openRoomsPage,
  runCommentAction,
  runLiveAction,
} from "./ui-events";
import { openSketch } from "./sketch-store.ts";
import { graphAtCaret } from "./graph-at-caret.ts";
import { toggleCheckSteps } from "./check-steps/prefs.ts";
import { hasSteps, playSteps } from "./play-steps/find.ts";
import { uiVariantLabel, type UiVariant } from "./ui-variant";
import type { EditorMode } from "./editor-mode";
import type { NewRoomOptions, ViewMode } from "./types";
import { noteMacrosOffer, writeTeamMacros } from "./team/note-macros";
import { saveReadingWidth } from "./reading-width-prefs";

export type VimTexCommandGroup = "Room" | "Note" | "View" | "Settings" | "Help";

export type VimTexCommandIcon =
  | "link"
  | "file-plus"
  | "layout-template"
  | "bookmark-plus"
  | "file-up"
  | "file-code"
  | "file-text"
  | "file-down"
  | "copy"
  | "columns"
  | "eye"
  | "keyboard"
  | "message-square"
  | "list-tree"
  | "help-circle"
  | "settings"
  | "sparkles"
  | "panels";

export type VimTexCommand = {
  id: string;
  label: string;
  keywords: string;
  hint?: string;
  group: VimTexCommandGroup;
  icon: VimTexCommandIcon;
  run: () => void;
};

export type CommandCatalogInput = {
  roomId: string | null;
  note: string;
  editorMode: EditorMode;
  uiVariant: UiVariant;
  chatOpen: boolean;
  onNewRoom: (opts?: NewRoomOptions) => void;
  onOpenSheetPicker: () => void;
  onEditorModeChange: (mode: EditorMode) => void;
  onUiVariantChange: (variant: UiVariant) => void;
  onToggleChat: () => void;
  onOpenCheatsheet: () => void;
  onOpenPreferences: () => void;
  onOpenOnboarding: () => void;
  onSaveAsTemplate: () => void;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
  onTogglePreview?: () => void;
  outlineOpen?: boolean;
  onToggleOutline?: () => void;
  /** Studio Live view at a readable width. */
  readingWidth?: boolean;
};

export async function copyRoomLink(): Promise<void> {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  try {
    await navigator.clipboard.writeText(url.toString());
  } catch {
    try {
      window.prompt("Copy this room link:", url.toString());
    } catch {
      // ignore
    }
  }
}

export function buildVimTexCommands(input: CommandCatalogInput): VimTexCommand[] {
  const {
    roomId,
    note,
    viewMode,
    editorMode,
    uiVariant,
    chatOpen,
    outlineOpen,
    readingWidth,
    onNewRoom,
    onOpenSheetPicker,
    onViewModeChange,
    onEditorModeChange,
    onToggleChat,
    onToggleOutline,
    onTogglePreview,
    onOpenCheatsheet,
    onOpenPreferences,
    onOpenOnboarding,
    onSaveAsTemplate,
    onUiVariantChange,
  } = input;

  const list: VimTexCommand[] = [];
  if (roomId) {
    list.push({
      id: "copy-link",
      label: "Copy room link",
      keywords: "share invite url clipboard",
      hint: "Share",
      group: "Room",
      icon: "link",
      run: () => void copyRoomLink(),
    });
    list.push(
      {
        id: "live-present",
        label: "Ask everyone to follow me",
        keywords: "present presenter follow lead tutor teach live people",
        hint: "Live",
        group: "Room",
        icon: "eye",
        run: () => runLiveAction("present"),
      },
      {
        id: "live-point",
        label: "Point at an equation",
        keywords: "pointer highlight show laser live people",
        hint: "Live",
        group: "Room",
        icon: "eye",
        run: () => runLiveAction("point"),
      },
      {
        id: "comment-add",
        label: "Comment on the selection",
        keywords: "comment note review ask thread annotate discuss",
        hint: "Comments",
        group: "Note",
        icon: "message-square",
        run: () => runCommentAction({ type: "add" }),
      },
      {
        id: "comments-open",
        label: "Show comments",
        keywords: "comments panel threads replies resolved review",
        hint: "Comments",
        group: "Note",
        icon: "message-square",
        run: () => runCommentAction({ type: "open" }),
      },
    );
  }
  list.push({
    id: "new-sheet",
    label: "New sheet",
    keywords: "new room sheet blank fresh empty",
    hint: "Blank",
    group: "Room",
    icon: "file-plus",
    run: () => onNewRoom(),
  });
  list.push({
    id: "new-sheet-template",
    label: "Templates…",
    keywords: "new sheet template picker custom sheet types",
    hint: "Template",
    group: "Room",
    icon: "layout-template",
    run: () => onOpenSheetPicker(),
  });
  list.push({
    id: "your-rooms",
    label: "Your rooms",
    keywords: "rooms list recent manage pin rename forget move browser export",
    hint: "Room",
    group: "Room",
    icon: "panels",
    run: () => openRoomsPage(),
  });
  list.push({
    id: "save-template",
    label: "Save current note as template",
    keywords: "save custom template reuse library",
    hint: "Template",
    group: "Note",
    icon: "bookmark-plus",
    run: () => onSaveAsTemplate(),
  });
  const macros = noteMacrosOffer(note);
  if (macros) {
    list.push({
      id: "write-team-macros",
      label: macros,
      keywords: "team library newcommand definitions share link view",
      hint: "Macros",
      group: "Note",
      icon: "file-code",
      run: () => writeTeamMacros(),
    });
  }
  list.push(
    {
      id: "import-note",
      label: "Import LaTeX or Markdown",
      keywords: "upload open .tex .md file import",
      hint: "File",
      group: "Note",
      icon: "file-up",
      run: () => openNoteImport(),
    },
    {
      id: "export-tex",
      label: "Export as LaTeX (Overleaf)",
      keywords: "download .tex save overleaf compile pdflatex",
      hint: ".tex",
      group: "Note",
      icon: "file-code",
      run: () => exportAsTex(note),
    },
    {
      id: "export-md",
      label: "Export as Markdown ($ math)",
      keywords: "download .md save obsidian github jupyter",
      hint: ".md",
      group: "Note",
      icon: "file-text",
      run: () => exportAsMd(note),
    },
    {
      id: "export-pdf",
      label: "Export as PDF (print)",
      keywords: "download print save pdf paper",
      hint: "PDF",
      group: "Note",
      icon: "file-down",
      run: () => exportAsPdf(note),
    },
    {
      id: "copy-vimtex-source",
      label: "Copy VimTex source",
      keywords: "copy clipboard verbatim lossless buffer",
      hint: "Copy",
      group: "Note",
      icon: "copy",
      run: () => copyVimtexSourceToClipboard(note),
    },
  );
  if (viewMode && onViewModeChange) {
    list.push({
      id: "toggle-view",
      label:
        viewMode === "split" ? "Switch to Live view" : "Switch to Split view",
      keywords: "view preview live split render",
      hint: "View",
      group: "View",
      icon: "columns",
      run: () => onViewModeChange(viewMode === "split" ? "realtime" : "split"),
    });
  }
  if (viewMode && onViewModeChange && uiVariant === "studio") {
    list.push({
      id: "toggle-reading-width",
      label: readingWidth ? "Turn off reading width" : "Turn on reading width",
      keywords: "reading width page centre center margin comments live view",
      hint: "View",
      group: "View",
      icon: "file-text",
      run: () => {
        saveReadingWidth(!readingWidth);
        // It only shows in Live view, so go there when turning it on.
        if (!readingWidth && viewMode === "split") onViewModeChange("realtime");
      },
    });
  }
  if (onTogglePreview) {
    list.push({
      id: "toggle-preview",
      label: "Toggle preview",
      keywords: "preview render",
      hint: "View",
      group: "View",
      icon: "eye",
      run: () => onTogglePreview(),
    });
  }
  list.push({
    id: "add-sketch",
    label: "Add a sketch",
    keywords: "draw drawing diagram pen picture graph sketch",
    hint: "Note",
    group: "Note",
    icon: "file-plus",
    run: () => openSketch(null),
  });
  list.push({
    id: "graph-equation",
    label: "Graph the equation at the cursor",
    keywords: "graph caret plot curve function draw equation keyboard",
    hint: "Preview",
    group: "Note",
    icon: "eye",
    run: () =>
      void graphAtCaret(() => {
        if (viewMode === "realtime") onViewModeChange?.("split");
        else onTogglePreview?.();
      }),
  });
  list.push({
    id: "test-yourself",
    label: "Test yourself",
    keywords: "test yourself recall practice quiz questions flashcards revise study",
    hint: "Note",
    group: "Note",
    icon: "help-circle",
    run: () => openRecall(note),
  });
  list.push({
    id: "toggle-check-steps",
    label: "Check steps: turn on or off",
    keywords: "check steps derivation algebra maths lines follow verify",
    hint: "Preview",
    group: "View",
    icon: "eye",
    run: () => {
      // The marks sit in the preview, so turning them on opens it.
      if (!toggleCheckSteps() || document.querySelector(".latex-preview")) return;
      if (viewMode === "realtime") onViewModeChange?.("split");
      else onTogglePreview?.();
    },
  });
  if (hasSteps(note)) {
    list.push({
      id: "play-steps",
      label: "Play steps",
      keywords: "play steps derivation one line at a time lecture explain read aloud",
      hint: "Note",
      group: "View",
      icon: "eye",
      run: () => playSteps(),
    });
  }
  const otherMode = editorMode === "vim" ? "standard" : "vim";
  list.push({
    id: "toggle-editor-mode",
    label:
      editorMode === "vim" ? "Switch to Standard keys" : "Switch to Vim keys",
    keywords: "vim standard editing mode keys",
    hint: "Editor",
    group: "View",
    icon: "keyboard",
    run: () => onEditorModeChange(otherMode),
  });
  list.push({
    id: "toggle-chat",
    label: chatOpen ? "Close room chat" : "Open room chat",
    keywords: "chat panel messages",
    hint: "Chat",
    group: "View",
    icon: "message-square",
    run: () => onToggleChat(),
  });
  if (onToggleOutline) {
    list.push({
      id: "toggle-outline",
      label: outlineOpen ? "Close document outline" : "Open document outline",
      keywords: "outline sections todo headings structure",
      hint: "Outline",
      group: "View",
      icon: "list-tree",
      run: () => onToggleOutline(),
    });
  }
  list.push({
    id: "cheatsheet",
    label: "Open shortcuts & tips",
    keywords: "help shortcuts tips vim keys reference",
    hint: "Help",
    group: "Help",
    icon: "help-circle",
    run: () => onOpenCheatsheet(),
  });
  list.push({
    id: "preferences",
    label: "Open preferences",
    keywords: "settings preferences editor keys workspace style",
    hint: "Editor",
    group: "Settings",
    icon: "settings",
    run: () => onOpenPreferences(),
  });
  list.push({
    id: "onboarding",
    label: "Show welcome intro",
    keywords: "welcome onboarding intro get started help",
    hint: "Help",
    group: "Help",
    icon: "sparkles",
    run: () => onOpenOnboarding(),
  });
  const otherVariant = uiVariant === "studio" ? "forge" : "studio";
  list.push({
    id: "switch-shell",
    label: `Switch to ${uiVariantLabel(otherVariant)} shell`,
    keywords: "shell ui theme forge studio variant",
    hint: "Shell",
    group: "Settings",
    icon: "panels",
    run: () => onUiVariantChange(otherVariant),
  });
  return list;
}
