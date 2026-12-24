"use client";

import dynamic from "next/dynamic";
import { useState, type ComponentType } from "react";

/** Every on-demand chunk below, so an idle page can fetch them ahead of use. */
const loaders: Array<() => Promise<unknown>> = [];

function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>) {
  loaders.push(load);
  return dynamic<P>(load, { ssr: false });
}

/** A dialog whose code loads the first time it opens, then stays mounted. */
function lazyDialog<P extends { open: boolean }>(
  load: () => Promise<ComponentType<P>>,
) {
  const Dialog = lazyPanel(load) as ComponentType<P>;
  return function LazyDialog(props: P) {
    const [opened, setOpened] = useState(props.open);
    if (props.open && !opened) setOpened(true);
    return opened ? <Dialog {...props} /> : null;
  };
}

export const VimCheatsheetDialog = lazyDialog(() =>
  import("@/components/VimCheatsheetDialog").then((m) => m.VimCheatsheetDialog),
);
export const RecallDialog = lazyDialog(() =>
  import("@/components/RecallDialog").then((m) => m.RecallDialog),
);
export const TemplateVariablesDialog = lazyDialog(() =>
  import("@/components/TemplateVariablesDialog").then(
    (m) => m.TemplateVariablesDialog,
  ),
);
export const SaveTemplateDialog = lazyDialog(() =>
  import("@/components/SaveTemplateDialog").then((m) => m.SaveTemplateDialog),
);
export const NewSheetDialog = lazyDialog(() =>
  import("@/components/NewSheetDialog").then((m) => m.NewSheetDialog),
);
export const RoomSettingsDialog = lazyDialog(() =>
  import("@/components/RoomSettingsDialog").then((m) => m.RoomSettingsDialog),
);
export const CommandPalette = lazyDialog(() =>
  import("@/components/CommandPalette").then((m) => m.CommandPalette),
);
export const PreferencesDialog = lazyDialog(() =>
  import("@/components/PreferencesDialog").then((m) => m.PreferencesDialog),
);
export const EnhancedCommandPalette = lazyDialog(() =>
  import("@/components/studio/enhanced/EnhancedCommandPalette").then(
    (m) => m.EnhancedCommandPalette,
  ),
);
export const EnhancedPreferencesDrawer = lazyDialog(() =>
  import("@/components/studio/enhanced/EnhancedPreferencesDrawer").then(
    (m) => m.EnhancedPreferencesDrawer,
  ),
);

export const RoomHistoryPanel = lazyPanel(() =>
  import("@/components/RoomHistoryPanel").then((m) => m.RoomHistoryPanel),
);
export const CommentsPanel = lazyPanel(() =>
  import("@/components/comments/CommentsPanel").then((m) => m.CommentsPanel),
);
export const StudioRoomChat = lazyPanel(() =>
  import("@/components/studio/StudioRoomChat").then((m) => m.StudioRoomChat),
);
export const RoomChatSidebar = lazyPanel(() =>
  import("@/components/RoomChatSidebar").then((m) => m.RoomChatSidebar),
);

/**
 * Fetch the on-demand chunks once the page has settled, so first use is
 * instant and still works offline or after a new deploy. Skipped on data saver.
 */
export function preloadPanelsWhenIdle(): () => void {
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  if (connection?.saveData) return () => {};
  const id = window.setTimeout(() => {
    for (const load of loaders) void load().catch(() => {});
  }, 4000);
  return () => window.clearTimeout(id);
}
