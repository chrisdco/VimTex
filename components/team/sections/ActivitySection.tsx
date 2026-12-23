"use client";

import { useCallback, useMemo, useState } from "react";
import { dateStamp, downloadFile } from "@/lib/download-file";
import { activityKinds, describeEntry, entriesToCsv } from "@/lib/team/activity";
import { teamFetch } from "@/lib/team/client";
import type { AuditEntry, TeamMember } from "@/lib/team/contract";
import { CURRENT_PLAN, limit } from "@/lib/team/plans";
import { dateFrom } from "../dates";
import "@/app/team/people.css";
import type { SectionProps } from "../sections";
import { Empty, ErrorLine, Field, SectionHead, useAction, useLoad } from "../ui";

type Page = { entries: AuditEntry[]; next: number | null };

const dayOf = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeOf = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export default function ActivitySection({ team }: SectionProps) {
  const [member, setMember] = useState("");
  const [kind, setKind] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = useMemo(() => {
    const start = from ? new Date(`${from}T00:00:00`).getTime() : NaN;
    const wanted = {
      member,
      action: kind && `${kind}.`,
      since: Number.isNaN(start) ? "" : String(start),
      until: String(dateFrom(to) ?? ""),
    };
    return new URLSearchParams(Object.entries(wanted).filter(([, value]) => value)).toString();
  }, [member, kind, from, to]);

  const read = useCallback(
    (more: string, signal?: AbortSignal) => teamFetch<Page>(team.id, `/audit?${query}${more}`, { signal }),
    [team.id, query],
  );
  const load = useCallback(async (signal: AbortSignal) => ({ query, ...(await read("", signal)) }), [query, read]);
  const loadPeople = useCallback(
    (signal: AbortSignal) => teamFetch<{ members: TeamMember[] }>(team.id, "/members", { signal }),
    [team.id],
  );
  const first = useLoad(load);
  const people = useLoad(loadPeople);
  const [older, setOlder] = useState<(Page & { query: string }) | null>(null);
  const { busy, error, run } = useAction();

  // Pages loaded for another filter don't belong under this one.
  const rest = older && older.query === first.data?.query ? older : null;
  const entries = useMemo(() => [...(first.data?.entries ?? []), ...(rest?.entries ?? [])], [first.data, rest]);
  const next = rest ? rest.next : (first.data?.next ?? null);

  const names = new Map(entries.filter((e) => e.actorId).map((e) => [e.actorId!, e.actorName]));
  for (const m of people.data?.members ?? []) names.set(m.id, m.name);
  const kinds = activityKinds(entries);

  const days: { day: string; entries: AuditEntry[] }[] = [];
  for (const entry of entries) {
    const day = dayOf(entry.at);
    if (days.at(-1)?.day !== day) days.push({ day, entries: [] });
    days.at(-1)!.entries.push(entry);
  }

  const loadMore = () =>
    run(async () => {
      const page = await read(`&before=${next}`);
      setOlder({ query, entries: [...(rest?.entries ?? []), ...page.entries], next: page.next });
    });
  const download = () =>
    run(async () => {
      const all: AuditEntry[] = [];
      let before: number | null = null;
      do {
        const page: Page = await read(`&limit=200${before ? `&before=${before}` : ""}`);
        all.push(...page.entries);
        before = page.next;
      } while (before);
      downloadFile(`vimtex-activity-${dateStamp(Date.now())}.csv`, entriesToCsv(all), "text/csv;charset=utf-8");
    });

  return (
    <>
      <SectionHead
        title="Activity"
        intro={`Who changed what in this team. Entries are kept for ${limit(CURRENT_PLAN, "logDays")} days. Notes, links and keys are never written here.`}
      >
        <button type="button" className="vt-team-btn" disabled={busy || entries.length === 0} onClick={() => void download()}>
          Download as CSV
        </button>
      </SectionHead>
      <div className="vt-team-tools vt-activity-tools">
        <Field label="Person">
          <select className="vt-team-input" value={member} onChange={(e) => setMember(e.target.value)}>
            <option value="">Everyone</option>
            {[...names]
              .sort((a, b) => a[1].localeCompare(b[1]))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="About">
          <select className="vt-team-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Everything</option>
            {kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="From">
          <input type="date" className="vt-team-input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <input type="date" className="vt-team-input" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <ErrorLine>{first.error ?? error}</ErrorLine>
      {!first.data && !first.error ? <p role="status">Loading activity…</p> : null}
      {first.data && entries.length === 0 ? (
        <Empty title="Nothing matches">
          <button
            type="button"
            className="vt-team-btn"
            onClick={() => {
              setMember("");
              setKind("");
              setFrom("");
              setTo("");
            }}
          >
            Show everything
          </button>
        </Empty>
      ) : null}
      {days.map(({ day, entries: list }) => (
        <section key={day} className="vt-activity-day">
          <h2>{day}</h2>
          <ul>
            {list.map((entry) => (
              <li key={entry.id}>
                <time dateTime={new Date(entry.at).toISOString()}>{timeOf(entry.at)}</time>
                <span>{describeEntry(entry)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {next ? (
        <button type="button" className="vt-team-btn" disabled={busy} onClick={() => void loadMore()}>
          {busy ? "Loading…" : "Show older"}
        </button>
      ) : null}
    </>
  );
}
