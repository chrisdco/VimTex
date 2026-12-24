"use client";

import "@/app/team/people.css";
import "@/app/team/connections.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo, TeamMember } from "@/lib/team/contract";
import { HANDOUT_TITLE_MAX, type Handout, type HandoutCopy } from "@/lib/team/handouts";
import type { TeamTemplate } from "@/lib/team/library";
import { can } from "@/lib/team/policy";
import { extractTemplateVariables, fillTemplateVariables } from "@/lib/templates";
import { teamRoomUrl } from "../AddRoom";
import { Checks } from "../connections/Checks";
import { momentFrom, momentValue } from "../dates";
import type { SectionProps } from "../sections";
import { ago, ConfirmButton, Empty, ErrorLine, Field, SectionHead, StatusLine, useAction, useLoad, when } from "../ui";

export default function HandoutsSection({ team }: SectionProps) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [{ handouts }, { members }] = await Promise.all([
        teamFetch<{ handouts: Handout[] }>(team.id, "/handouts", { signal }),
        teamFetch<{ members: TeamMember[] }>(team.id, "/members", { signal }),
      ]);
      // Owners and admins can open every room, so a copy "for" them would mean nothing.
      return { handouts, students: members.filter((m) => !can(m.role, "room.manage")), now: Date.now() };
    },
    [team.id],
  );
  const { data, error, reload } = useLoad(load);
  const [making, setMaking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState("");

  const waiting = data?.handouts.some((h) => h.copies.some((c) => c.state === "waiting")) ?? false;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(reload, 3000);
    return () => clearTimeout(timer);
  }, [waiting, data, reload]);

  return (
    <>
      <SectionHead
        title="Handouts"
        intro="Give each student their own copy of a template. They see only their copy; you see them all."
      >
        <button
          type="button"
          className="vt-team-btn vt-team-btn--solid"
          aria-expanded={making}
          onClick={() => setMaking(!making)}
        >
          Hand out a template
        </button>
      </SectionHead>
      {making && data ? (
        <NewHandout
          team={team}
          students={data.students}
          onClose={() => setMaking(false)}
          onMade={(id, title) => {
            setMaking(false);
            setOpen(id);
            setSaid(`Handed out “${title}”.`);
            reload();
          }}
        />
      ) : null}
      <StatusLine>{said}</StatusLine>
      <ErrorLine>{error}</ErrorLine>
      {!data ? (
        error ? null : <p role="status">Loading handouts…</p>
      ) : data.handouts.length === 0 ? (
        making ? null : (
          <Empty title="Nothing handed out yet">
            <p>Write a template in the Library first, then hand it out here.</p>
          </Empty>
        )
      ) : (
        <ul className="vt-team-rows" aria-label="Handouts">
          {data.handouts.map((handout) => {
            const started = handout.copies.filter((c) => c.openedAt !== null).length;
            return (
              <li key={handout.id}>
                <div className="vt-team-row vt-people-row">
                  <p>
                    {handout.title}
                    <small>
                      By {handout.madeByName}, {when(handout.madeAt)}
                      {handout.dueAt ? `. Until ${when(handout.dueAt)}` : ""}
                    </small>
                  </p>
                  <span>
                    {started} of {handout.copies.length} started
                  </span>
                  <button
                    type="button"
                    className="vt-team-btn vt-team-btn--quiet"
                    aria-expanded={open === handout.id}
                    onClick={() => setOpen(open === handout.id ? null : handout.id)}
                  >
                    {open === handout.id ? "Close" : "Copies"}
                    <span className="sr-only"> of {handout.title}</span>
                  </button>
                </div>
                {open === handout.id ? (
                  <HandoutPanel
                    teamId={team.id}
                    handout={handout}
                    students={data.students}
                    now={data.now}
                    onChanged={(what) => {
                      setSaid(what);
                      reload();
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function NewHandout({
  team,
  students,
  onClose,
  onMade,
}: {
  team: TeamInfo;
  students: TeamMember[];
  onClose: () => void;
  onMade: (id: string, title: string) => void;
}) {
  const load = useCallback(
    (signal: AbortSignal) =>
      teamFetch<{ templates: TeamTemplate[] }>(team.id, "/library/templates", { signal }),
    [team.id],
  );
  const { data, error: loadError } = useLoad(load);
  const [template, setTemplate] = useState<{ id: string; content: string } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [title, setTitle] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [due, setDue] = useState("");
  const { busy, error, run } = useAction();
  // The server puts each student's own name in place of {{name}}.
  const variables = template ? extractTemplateVariables(template.content).filter((v) => v !== "name") : [];

  const choose = (id: string) =>
    run(async () => {
      const { content } = await teamFetch<{ content: string }>(team.id, `/library/templates/${id}`);
      setTemplate({ id, content });
      setTitle(data!.templates.find((t) => t.id === id)!.title.slice(0, HANDOUT_TITLE_MAX));
    });
  const make = () =>
    run(async () => {
      const { id } = await teamFetch<{ id: string }>(team.id, "/handouts", {
        method: "POST",
        body: {
          title,
          text: fillTemplateVariables(template!.content, values),
          memberIds: people,
          dueAt: momentFrom(due),
        },
      });
      onMade(id, title);
    });

  return (
    <form
      className="vt-team-panel"
      aria-label="Hand out a template"
      onSubmit={(e) => {
        e.preventDefault();
        void make();
      }}
    >
      <ErrorLine>{loadError}</ErrorLine>
      {data?.templates.length === 0 ? (
        <p>There are no templates yet. Write one in the Library first.</p>
      ) : students.length === 0 ? (
        <p>There is nobody to hand it to yet. Invite your students as members or guests first.</p>
      ) : (
        <>
          <div className="vt-team-fields">
            <Field label="Template">
              <select
                autoFocus
                required
                className="vt-team-input"
                value={template?.id ?? ""}
                onChange={(e) => void choose(e.target.value)}
              >
                <option value="" disabled>
                  {data ? "Choose one" : "Loading…"}
                </option>
                {data?.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Title" hint="Each copy is called this and the student’s name.">
              <input
                required
                maxLength={HANDOUT_TITLE_MAX}
                className="vt-team-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="Deadline (optional)" hint="After this, students can only read their copy.">
              <input
                type="datetime-local"
                className="vt-team-input"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </Field>
            {variables.map((name) => (
              <Field key={name} label={name} hint="The same in every copy.">
                <input
                  required
                  className="vt-team-input"
                  value={values[name] ?? ""}
                  onChange={(e) => setValues({ ...values, [name]: e.target.value })}
                />
              </Field>
            ))}
          </div>
          <StudentPicker students={students} value={people} onChange={setPeople} />
        </>
      )}
      <ErrorLine>{error}</ErrorLine>
      <div className="vt-team-actions">
        <button
          type="submit"
          className="vt-team-btn vt-team-btn--solid"
          disabled={busy || !template || people.length === 0}
        >
          {people.length > 1 ? `Hand out ${people.length} copies` : "Hand out"}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  );
}

function StudentPicker({
  students,
  value,
  onChange,
}: {
  students: TeamMember[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const all = value.length === students.length;
  return (
    <div className="vt-handout-people">
      <Checks
        legend="Who gets a copy"
        options={students.map((m) => ({ id: m.id, label: m.role === "guest" ? `${m.name} (guest)` : m.name }))}
        value={value}
        onChange={onChange}
      />
      {students.length > 1 ? (
        <button
          type="button"
          className="vt-team-btn vt-team-btn--quiet"
          onClick={() => onChange(all ? [] : students.map((m) => m.id))}
        >
          {all ? "Choose nobody" : `Choose all ${students.length}`}
        </button>
      ) : null}
    </div>
  );
}

function progress(copy: HandoutCopy, now: number): string {
  if (copy.state === "waiting") return "Being made…";
  if (copy.state === "trash") return "In the trash";
  if (copy.openedAt === null) return "Not started";
  return copy.changedAt ? `Changed ${ago(copy.changedAt, now)}` : `Opened ${ago(copy.openedAt, now)}`;
}

function HandoutPanel({
  teamId,
  handout,
  students,
  now,
  onChanged,
}: {
  teamId: string;
  handout: Handout;
  students: TeamMember[];
  now: number;
  onChanged: (what: string) => void;
}) {
  const path = `/handouts/${handout.id}`;
  const { busy, error, run } = useAction();
  const [extending, setExtending] = useState<string | null>(null);
  const [more, setMore] = useState<string[]>([]);
  const missing = useMemo(() => {
    const have = new Set(handout.copies.map((c) => c.memberId));
    return students.filter((m) => !have.has(m.id));
  }, [handout, students]);

  const change = (method: "PATCH" | "POST" | "DELETE", suffix: string, body: object | undefined, done: string) =>
    run(async () => {
      await teamFetch(teamId, path + suffix, { method, body });
      setExtending(null);
      setMore([]);
      onChanged(done);
    });

  return (
    <div className="vt-team-panel" role="group" aria-label={`Copies of ${handout.title}`}>
      <ErrorLine>{error}</ErrorLine>
      <Deadline
        key={handout.dueAt}
        label="Deadline for everyone"
        value={handout.dueAt}
        busy={busy}
        onSave={(dueAt) => void change("PATCH", "", { dueAt }, dueAt ? "Deadline saved." : "There is no deadline now.")}
      />
      <ul className="vt-team-rows vt-access" aria-label={`People with a copy of ${handout.title}`}>
        {handout.copies.map((copy) => (
          <li key={copy.memberId}>
            <div className="vt-team-row vt-people-row vt-handout-row">
              <p>
                {copy.state === "ready" ? (
                  <a href={teamRoomUrl(teamId, copy.roomId)}>{copy.name}</a>
                ) : (
                  copy.name
                )}
                {copy.closed || copy.dueAt ? (
                  <small>
                    {copy.closed ? "Closed, view only" : `Own deadline: ${when(copy.dueAt)}`}
                  </small>
                ) : null}
              </p>
              <span>{progress(copy, now)}</span>
              {handout.dueAt || copy.dueAt ? (
                <button
                  type="button"
                  className="vt-team-btn vt-team-btn--quiet"
                  aria-expanded={extending === copy.memberId}
                  onClick={() => setExtending(extending === copy.memberId ? null : copy.memberId)}
                >
                  More time<span className="sr-only"> for {copy.name}</span>
                </button>
              ) : (
                <span />
              )}
            </div>
            {extending === copy.memberId ? (
              <Deadline
                label={`Deadline for ${copy.name}`}
                value={copy.dueAt}
                empty="Same as everyone"
                busy={busy}
                onSave={(dueAt) =>
                  void change("PATCH", `/people/${copy.memberId}`, { dueAt }, `Deadline of ${copy.name} saved.`)
                }
              />
            ) : null}
          </li>
        ))}
      </ul>
      {missing.length > 0 ? (
        <form
          className="vt-team-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void change("POST", "/people", { memberIds: more }, `Handed out ${more.length} more.`);
          }}
        >
          <StudentPicker students={missing} value={more} onChange={setMore} />
          <div className="vt-team-actions">
            <button type="submit" className="vt-team-btn" disabled={busy || more.length === 0}>
              Give them a copy too
            </button>
          </div>
        </form>
      ) : null}
      <span>
        <ConfirmButton
          question={`Take “${handout.title}” off this list? The copies stay as rooms, and the deadline no longer counts.`}
          confirm="Take off"
          onConfirm={() => void change("DELETE", "", undefined, "Taken off the list. The copies are still in Rooms.")}
        >
          Take off this list
        </ConfirmButton>
      </span>
    </div>
  );
}

function Deadline({
  label,
  value,
  empty = "No deadline",
  busy,
  onSave,
}: {
  label: string;
  value: number | null;
  /** What it means to have none. */
  empty?: string;
  busy: boolean;
  onSave: (time: number | null) => void;
}) {
  const [text, setText] = useState(value ? momentValue(value) : "");
  return (
    <form
      className="vt-team-inline"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(momentFrom(text));
      }}
    >
      <Field label={label}>
        <input
          type="datetime-local"
          required
          className="vt-team-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <button type="submit" className="vt-team-btn" disabled={busy}>
        Save
      </button>
      {value ? (
        <button type="button" className="vt-team-btn vt-team-btn--quiet" disabled={busy} onClick={() => onSave(null)}>
          {empty}
        </button>
      ) : null}
    </form>
  );
}
