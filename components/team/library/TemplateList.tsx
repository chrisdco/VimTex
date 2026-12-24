"use client";

import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import { LIBRARY_LIMITS, type TeamTemplate } from "@/lib/team/library";
import { extractTemplateVariables } from "@/lib/templates";
import { ConfirmButton, ErrorLine, Field, useLoad, when } from "../ui";
import { useStartFromTemplate } from "./useStartFromTemplate";

type Draft = { id: string | null; title: string; note: string; content: string; changedAt?: number };
const BLANK: Draft = { id: null, title: "", note: "", content: "" };

export function TemplateList({
  teamId,
  canWrite,
  canStart,
}: {
  teamId: string;
  canWrite: boolean;
  canStart: boolean;
}) {
  const load = useCallback(
    (signal: AbortSignal) =>
      teamFetch<{ templates: TeamTemplate[] }>(teamId, "/library/templates", { signal }),
    [teamId],
  );
  const { data, error: loadError, reload } = useLoad(load);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const room = useStartFromTemplate(teamId);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    }
    setBusy(false);
  };
  const edit = (template: TeamTemplate) =>
    attempt(async () => {
      const { content } = await teamFetch<{ content: string }>(
        teamId,
        `/library/templates/${template.id}`,
      );
      setDraft({ ...template, content });
    });
  const save = ({ id, title, note, content, changedAt }: Draft) =>
    attempt(async () => {
      await teamFetch(teamId, `/library/templates${id ? `/${id}` : ""}`, {
        method: id ? "PATCH" : "POST",
        body: { title, note, content, ...(id ? { changedAt } : {}) },
      });
      setDraft(null);
      reload();
    });
  const remove = (id: string) =>
    attempt(async () => {
      await teamFetch(teamId, `/library/templates/${id}`, { method: "DELETE" });
      reload();
    });

  if (!data) {
    return loadError ? <ErrorLine>{loadError}</ErrorLine> : <p className="vt-lib-quiet">Loading…</p>;
  }
  const form = draft ? (
    <TemplateForm
      key={draft.id}
      start={draft}
      busy={busy}
      error={error}
      onSave={save}
      onCancel={() => {
        setDraft(null);
        setError(null);
      }}
    />
  ) : null;

  return (
    <>
      {canWrite ? (
        <div className="vt-lib-bar">
          <button
            type="button"
            className="vt-team-btn vt-team-btn--solid"
            aria-expanded={draft?.id === null}
            onClick={() => setDraft(draft?.id === null ? null : BLANK)}
          >
            Add template
          </button>
        </div>
      ) : null}
      {draft?.id === null ? form : null}
      {draft ? null : <ErrorLine>{error ?? room.error}</ErrorLine>}
      {data.templates.length === 0 && !draft ? (
        <p className="vt-lib-empty">
          {canWrite
            ? "No templates yet. Write one here, or open a team room and choose “Save as template”."
            : "No templates yet. Members of the team can add them."}
        </p>
      ) : (
        <ul className="vt-lib-templates" aria-label="Templates">
          {data.templates.map((template) => (
            <li key={template.id}>
              {draft?.id === template.id ? (
                form
              ) : (
                <>
                  <div>
                    <h3>{template.title}</h3>
                    {template.note ? <p>{template.note}</p> : null}
                    <p className="vt-lib-quiet">
                      {template.changedBy}, {when(template.changedAt)}
                    </p>
                  </div>
                  <div className="vt-lib-buttons">
                    {canStart ? (
                      <button
                        type="button"
                        className="vt-team-btn"
                        disabled={room.busy !== null}
                        aria-label={`Start a room from ${template.title}`}
                        onClick={() => void room.start(template)}
                      >
                        {room.busy === template.id ? "Making the room…" : "Start a room"}
                      </button>
                    ) : null}
                    {canWrite ? (
                      <>
                        <button
                          type="button"
                          className="vt-team-btn vt-team-btn--quiet"
                          disabled={busy}
                          aria-label={`Change ${template.title}`}
                          onClick={() => void edit(template)}
                        >
                          Change
                        </button>
                        <ConfirmButton
                          question={`Delete “${template.title}”? Rooms made from it stay as they are.`}
                          confirm="Delete"
                          onConfirm={() => void remove(template.id)}
                        >
                          Delete
                        </ConfirmButton>
                      </>
                    ) : null}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {room.dialog}
    </>
  );
}

function TemplateForm({
  start,
  busy,
  error,
  onSave,
  onCancel,
}: {
  start: Draft;
  busy: boolean;
  error: string | null;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(start);
  const variables = extractTemplateVariables(draft.content);
  return (
    <form
      className="vt-lib-form vt-lib-form--template"
      aria-label={start.id ? `Change ${start.title}` : "New template"}
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <Field label="Title">
        <input
          required
          autoFocus
          className="vt-team-input"
          maxLength={LIBRARY_LIMITS.templateTitle}
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </Field>
      <Field label="Note (optional)">
        <input
          className="vt-team-input"
          maxLength={LIBRARY_LIMITS.note}
          placeholder="What it is for"
          value={draft.note}
          onChange={(e) => setDraft({ ...draft, note: e.target.value })}
        />
      </Field>
      <Field
        label="Text"
        hint={
          variables.length > 0
            ? `Asks for ${variables.join(", ")} when a room starts from it.`
            : "Write {{course}} to be asked for a value when a room starts from it."
        }
      >
        <textarea
          required
          className="vt-team-input vt-team-mono vt-lib-textarea"
          rows={14}
          maxLength={LIBRARY_LIMITS.templateText}
          value={draft.content}
          onChange={(e) => setDraft({ ...draft, content: e.target.value })}
        />
      </Field>
      <ErrorLine>{error}</ErrorLine>
      <div className="vt-lib-buttons">
        <button type="submit" disabled={busy} className="vt-team-btn vt-team-btn--solid">
          {busy ? "Saving…" : "Save template"}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
