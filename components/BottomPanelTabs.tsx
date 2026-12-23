"use client";

import type { ReactNode } from "react";
import {
  ChatIcon,
  CommentsIcon,
  HistoryIcon,
  PreviewIcon,
  ReferenceIcon,
} from "@/components/SidePanelRail";

export type BottomPanelTabsProps = {
  problemOpen: boolean;
  previewOpen: boolean;
  chatOpen: boolean;
  historyOpen: boolean;
  /** Null while the room has no comments. */
  commentsOpen: boolean | null;
  disabled?: boolean;
  onToggleProblem: () => void;
  onTogglePreview: () => void;
  onToggleChat: () => void;
  onToggleHistory: () => void;
  onToggleComments: () => void;
};

export function BottomPanelTabs({
  problemOpen,
  previewOpen,
  chatOpen,
  historyOpen,
  commentsOpen,
  disabled,
  onToggleProblem,
  onTogglePreview,
  onToggleChat,
  onToggleHistory,
  onToggleComments,
}: BottomPanelTabsProps) {
  return (
    <nav
      className="vt-bottom-tabs md:hidden"
      aria-label="Right panels"
      data-disabled={disabled ? "true" : undefined}
    >
      <BottomTabButton
        label="Problem"
        pressed={problemOpen}
        disabled={disabled}
        onClick={onToggleProblem}
        icon={<ReferenceIcon />}
      />
      <BottomTabButton
        label="Preview"
        pressed={previewOpen}
        disabled={disabled}
        onClick={onTogglePreview}
        icon={<PreviewIcon />}
      />
      <BottomTabButton
        label="History"
        pressed={historyOpen}
        disabled={disabled}
        onClick={onToggleHistory}
        icon={<HistoryIcon />}
      />
      {commentsOpen !== null ? (
        <BottomTabButton
          label="Comments"
          pressed={commentsOpen}
          disabled={disabled}
          onClick={onToggleComments}
          icon={<CommentsIcon />}
        />
      ) : null}
      <BottomTabButton
        label="Chat"
        pressed={chatOpen}
        disabled={disabled}
        onClick={onToggleChat}
        icon={<ChatIcon />}
      />
    </nav>
  );
}

type BottomTabButtonProps = {
  label: string;
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon: ReactNode;
};

function BottomTabButton({
  label,
  pressed,
  disabled,
  onClick,
  icon,
}: BottomTabButtonProps) {
  const className = pressed
    ? "vt-bottom-tabs__btn vt-bottom-tabs__btn--active"
    : "vt-bottom-tabs__btn";

  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={className}
    >
      {icon}
      <span className="vt-bottom-tabs__label">{label}</span>
    </button>
  );
}
