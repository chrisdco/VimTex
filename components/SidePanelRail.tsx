"use client";

import type { ReactNode } from "react";
import { SafeSvg } from "@/components/SafeSvg";

export type SidePanelRailProps = {
  side: "left" | "right";
  label: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
};

export function SidePanelRail({
  side,
  label,
  disabled,
  className,
  children,
}: SidePanelRailProps) {
  return (
    <nav
      className={`vt-panel-rail vt-panel-rail--${side}${className ? ` ${className}` : ""}`}
      aria-label={label}
      data-disabled={disabled ? "true" : undefined}
    >
      {children}
    </nav>
  );
}

export type SidePanelRailButtonProps = {
  label: string;
  pressed: boolean;
  disabled?: boolean;
  premium?: boolean;
  onClick: () => void;
  icon: ReactNode;
};

export function SidePanelRailButton({
  label,
  pressed,
  disabled,
  premium,
  onClick,
  icon,
}: SidePanelRailButtonProps) {
  const title = premium ? "Premium — live room chat" : label;

  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={
        pressed
          ? "vt-panel-rail__btn vt-panel-rail__btn--active"
          : premium
            ? "vt-panel-rail__btn vt-panel-rail__btn--premium"
            : "vt-panel-rail__btn"
      }
    >
      {icon}
      <span className="sr-only">{label}</span>
    </button>
  );
}

export function ReferenceIcon() {
  return (
    <SafeSvg width={18} height={18} viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect
        x="2.5"
        y="2.5"
        width="11"
        height="11"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      <path
        d="M5 6h6M5 8.5h4"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </SafeSvg>
  );
}

export function PreviewIcon() {
  return (
    <SafeSvg width={18} height={18} viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect
        x="2"
        y="3"
        width="7"
        height="10"
        rx="1.25"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      <path
        d="M10 5.5h4v7h-4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </SafeSvg>
  );
}

export function ChatIcon() {
  return (
    <SafeSvg width={18} height={18} viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v4A1.5 1.5 0 0 1 11.5 10H7l-2.5 2v-2H4.5A1.5 1.5 0 0 1 3 8.5v-4Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </SafeSvg>
  );
}

/** Two lines of text with a remark on them; the chat icon is the plain bubble. */
export function CommentsIcon({ size = 18 }: { size?: number }) {
  return (
    <SafeSvg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M2.5 3.5h11M2.5 6.5h4M2.5 9.5h3M2.5 12.5h3M9 7h3.5a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1H11l-1.5 1.5v-1.5H9a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SafeSvg>
  );
}

export function HistoryIcon() {
  return (
    <SafeSvg width={18} height={18} viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M8 3.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      <path
        d="M8 5.5V8l2 1.25M5.5 3 4 2"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SafeSvg>
  );
}
