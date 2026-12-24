"use client";

import type { ReactNode } from "react";

export type SidePanelHeaderProps = {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
};

export function SidePanelHeader({
  title,
  meta,
  actions,
}: SidePanelHeaderProps) {
  return (
    <header className="vt-panel-header">
      <div className="vt-panel-header__main">
        <h2 className="vt-title">{title}</h2>
        {meta ? <span className="vt-meta truncate">{meta}</span> : null}
      </div>
      {actions ? (
        <div className="vt-panel-header__actions">{actions}</div>
      ) : null}
    </header>
  );
}

/** A button's words, shortened by CSS where the panel is narrow. */
export function ToolLabel({ full, short }: { full: string; short: string }) {
  return (
    <>
      <span className="vt-label-full">{full}</span>
      <span className="vt-label-short">{short}</span>
    </>
  );
}
