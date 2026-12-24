"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  buildDiagnosticExplainRequest,
  buildDiagnosticFixRequest,
  type DiagnosticAiRequest,
} from "@/lib/diagnostics-ai-actions";
import {
  renderNoteDiagnostics,
  type MathDiagnostic,
} from "@/lib/render-note";
import { useSharedMacros } from "@/lib/use-shared-macros";
import {
  subscribeWriting,
  writingSpotIn,
  writingVersion,
} from "@/lib/writing-spot";

type StudioDiagnosticsBarProps = {
  note: string;
  canExplain?: boolean;
  canFix?: boolean;
  onRun: (request: DiagnosticAiRequest) => void;
};

/**
 * Compact Studio error strip — only mounts when there are math diagnostics.
 * An equation someone is still writing is not an error yet: showing it as one
 * would flash the strip, and resize the editor, on nearly every keystroke.
 */
export function StudioDiagnosticsBar({
  note,
  canExplain = false,
  canFix = false,
  onRun,
}: StudioDiagnosticsBarProps) {
  const macros = useSharedMacros();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- drawn again when a macro changes
  const all = useMemo(() => renderNoteDiagnostics(note), [note, macros]);
  useSyncExternalStore(subscribeWriting, writingVersion, writingVersion);
  const diagnostics = all.filter(
    ({ from, to, open }) =>
      // Up to the end of the closing delimiter, two characters on.
      writingSpotIn(from - 2, open ? to : to + 2, open) === null,
  );
  if (diagnostics.length === 0) return null;

  const showAi = canExplain || canFix;

  return (
    <div className="vt-studio-diag" role="region" aria-label="Math diagnostics">
      <p className="vt-studio-diag__title">
        {diagnostics.length} math error{diagnostics.length === 1 ? "" : "s"}
      </p>
      <ul className="vt-studio-diag__list">
        {diagnostics.slice(0, 5).map((diag, index) => (
          <DiagnosticRow
            key={`${diag.line}:${diag.column}:${index}`}
            note={note}
            diag={diag}
            canExplain={canExplain}
            canFix={canFix}
            showAi={showAi}
            onRun={onRun}
          />
        ))}
      </ul>
      {diagnostics.length > 5 ? (
        <p className="vt-studio-diag__more">+{diagnostics.length - 5} more</p>
      ) : null}
    </div>
  );
}

function DiagnosticRow({
  note,
  diag,
  canExplain,
  canFix,
  showAi,
  onRun,
}: {
  note: string;
  diag: MathDiagnostic;
  canExplain: boolean;
  canFix: boolean;
  showAi: boolean;
  onRun: (request: DiagnosticAiRequest) => void;
}) {
  return (
    <li className="vt-studio-diag__item">
      <span className="vt-studio-diag__loc">
        L{diag.line}:{diag.column}
      </span>
      <span className="vt-studio-diag__msg" title={diag.message}>
        {diag.message}
      </span>
      {showAi ? (
        <span className="vt-studio-diag__actions">
          {canExplain ? (
            <button
              type="button"
              className="vt-studio-diag__btn"
              onClick={() => onRun(buildDiagnosticExplainRequest(note, diag))}
            >
              Explain
            </button>
          ) : null}
          {canFix ? (
            <button
              type="button"
              className="vt-studio-diag__btn"
              onClick={() => onRun(buildDiagnosticFixRequest(note, diag))}
            >
              Fix
            </button>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}
