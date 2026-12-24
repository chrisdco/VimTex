import {
  whatFollowed,
  whyLeftOut,
  type AiChange,
  type ResolvedAiEdit,
} from "@/lib/ai-live-edit";

type AiEditNotesProps = {
  changes?: readonly AiChange[];
  changedBy?: ResolvedAiEdit["changedBy"];
  /** Leave one change out, or take it back in. */
  onSkipChange?: (changeId: string, skip: boolean) => void;
};

/** Can Accept still do anything? */
export function hasReadyChange(changes?: readonly AiChange[]): boolean {
  return !changes || changes.some((c) => c.state === "ready");
}

/** True when the note moved on so far that only a new answer helps. */
export function needsNewAnswer(changes: readonly AiChange[] = []): boolean {
  return changes.some((c) => ["changed", "gone", "twice"].includes(c.state));
}

/** "Accept", or how many of the changes Accept will apply. */
export function acceptLabel(changes: readonly AiChange[] = []): string {
  const ready = changes.filter((c) => c.state === "ready").length;
  const open = changes.filter((c) => c.state !== "done").length;
  return ready > 0 && ready < open ? `Accept ${ready} of ${open}` : "Accept";
}

/** Says what other people's typing did to an edit that waits for review. */
export function AiEditNotes({
  changes,
  changedBy = "nobody",
  onSkipChange,
}: AiEditNotesProps) {
  if (!changes) return null;
  const followed = whatFollowed(changes, changedBy);
  const choices = changes.filter((c) => c.state === "ready" || c.state === "skipped");

  return (
    <>
      <div role="status" className="vt-ai-edit-notes">
        {followed ? <p>{followed}</p> : null}
        {changes.length === 0 ? (
          <p>This answer does not change the note.</p>
        ) : changes.every((c) => c.state === "done") ? (
          <p>This change is already in the note.</p>
        ) : null}
        {changes
          .filter((c) => c.state !== "done" && whyLeftOut(c, changedBy))
          .map((change) => (
            <div key={change.id} className="vt-ai-edit-notes__item">
              <p>{whyLeftOut(change, changedBy)}</p>
              {change.now.trim() ? (
                <p>
                  <span className="vt-ai-edit-notes__label">Line {change.line} now</span>
                  <code>{clip(change.now)}</code>
                </p>
              ) : null}
              {change.wanted.trim() ? (
                <p>
                  <span className="vt-ai-edit-notes__label">AI wanted</span>
                  <code>{clip(change.wanted)}</code>
                </p>
              ) : null}
            </div>
          ))}
      </div>
      {onSkipChange && choices.length > 1 ? (
        <details className="vt-ai-edit-notes vt-ai-edit-notes__choose">
          <summary>Choose changes</summary>
          {choices.map((change) => (
            <label key={change.id}>
              <input
                type="checkbox"
                checked={change.state === "ready"}
                onChange={(event) => onSkipChange(change.id, !event.target.checked)}
              />
              <span>
                <span className="vt-ai-edit-notes__label">Line {change.line}</span>
                <code>{clip(change.wanted.trim() || `Remove: ${change.now.trim()}`)}</code>
              </span>
            </label>
          ))}
        </details>
      ) : null}
    </>
  );
}

function clip(text: string): string {
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}
