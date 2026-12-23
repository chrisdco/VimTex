import {
  MACRO_LIMITS,
  macroProblem,
  macroSet,
  macroSetProblem,
  commandNames,
  sameMacro,
  type Macro,
} from "../../../macros.ts";
import {
  LIBRARY_LIMITS,
  type LibraryMacro,
  type MacroVersion,
  type TeamTemplate,
} from "../../library.ts";
import { newId, TeamError, text, type Route } from "../http.ts";
import type { Actor, TeamContext, TeamFeature } from "../types.ts";

/**
 * Every change to a macro is a row that is never edited. The library now is the
 * newest row of each name; the library at version 7 is the newest row up to 7.
 */
type Row = {
  version: number;
  name: string;
  args: number;
  body: string;
  note: string;
  removed: number;
  at: number;
  by_name: string;
};

const SCHEMA = [
  [
    `CREATE TABLE library_macros (
      version INTEGER NOT NULL, name TEXT NOT NULL, args INTEGER NOT NULL, body TEXT NOT NULL,
      note TEXT NOT NULL, removed INTEGER NOT NULL, at INTEGER NOT NULL, by_name TEXT NOT NULL,
      PRIMARY KEY (name, version))`,
    `CREATE INDEX library_macros_version ON library_macros (version)`,
    `CREATE TABLE library_templates (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL, content TEXT NOT NULL,
      created_by TEXT NOT NULL, changed_by TEXT NOT NULL, changed_at INTEGER NOT NULL)`,
  ],
];

const DAY = 24 * 60 * 60 * 1000;

function rowsAt(ctx: TeamContext, version = Number.MAX_SAFE_INTEGER): Map<string, Row> {
  const rows = ctx.sql.all<Row>(
    `SELECT m.* FROM library_macros m
     JOIN (SELECT name, MAX(version) AS version FROM library_macros WHERE version <= ? GROUP BY name) n
       ON n.name = m.name AND n.version = m.version
     WHERE m.removed = 0 ORDER BY m.name COLLATE NOCASE, m.name`,
    version,
  );
  return new Map(rows.map((row) => [row.name, row]));
}

function currentVersion(ctx: TeamContext): number {
  return ctx.sql.all<{ v: number | null }>(`SELECT MAX(version) AS v FROM library_macros`)[0]?.v ?? 0;
}

type Draft = Macro & { note: string };

const sameRow = (a: Draft | undefined, b: Draft | undefined) => sameMacro(a, b) && a?.note === b?.note;

/** Writes one new version. `null` takes a macro out. Refuses a library that would not work. */
function change(
  ctx: TeamContext,
  actor: Actor,
  drafts: Map<string, Draft | null>,
  restored?: number,
): void {
  const now = rowsAt(ctx);
  const edits = [...drafts].filter(([name, draft]) => !sameRow(now.get(name), draft ?? undefined));
  if (edits.length === 0) return;

  const next = macroSet([...now.values()]) as Map<string, Macro>;
  for (const [name, draft] of edits) {
    if (draft) next.set(name, draft);
    else next.delete(name);
  }
  if (next.size > MACRO_LIMITS.count) {
    throw new TeamError(409, `A team can have ${MACRO_LIMITS.count} macros at most.`);
  }
  for (const { name, body } of next.values()) {
    for (const used of commandNames(body)) {
      if (drafts.get(used) === null && !next.has(used)) {
        throw new TeamError(409, `\\${used} is still used by \\${name}. Change \\${name} first.`);
      }
    }
    const problem = macroSetProblem(name, next);
    if (problem) throw new TeamError(400, `\\${name}: ${problem}`);
  }

  const version = currentVersion(ctx) + 1;
  ctx.sql.transaction(() => {
    for (const [name, draft] of edits) {
      const { args, body, note } = draft ?? now.get(name)!;
      ctx.sql.run(
        `INSERT INTO library_macros (version, name, args, body, note, removed, at, by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        version,
        name,
        args,
        body,
        note,
        draft ? 0 : 1,
        ctx.now(),
        actor.name,
      );
    }
    // A row can go once the row that replaced it is itself too old to go back past.
    ctx.sql.run(
      `DELETE FROM library_macros WHERE EXISTS (
         SELECT 1 FROM library_macros n
         WHERE n.name = library_macros.name AND n.version > library_macros.version AND n.at < ?)`,
      oldest(ctx),
    );
  });
  const names = (keep: (name: string, draft: Draft | null) => boolean) =>
    edits.filter(([name, draft]) => keep(name, draft)).map(([name]) => name);
  ctx.record(actor, {
    action: restored === undefined ? "library.macros_changed" : "library.macros_restored",
    detail: {
      version,
      ...(restored === undefined ? {} : { restored }),
      added: names((name, draft) => draft !== null && !now.has(name)),
      changed: names((name, draft) => draft !== null && now.has(name)),
      removed: names((_, draft) => draft === null),
    },
  });
}

const oldest = (ctx: TeamContext) => ctx.now() - LIBRARY_LIMITS.versionDays * DAY;

function optionalText(value: unknown, label: string, max: number): string {
  return typeof value === "string" && value.trim() ? text(value, label, max) : "";
}

function readDraft(value: unknown): Draft & { version: unknown } {
  const v = (value ?? {}) as Record<string, unknown>;
  const draft = {
    name: String(v.name ?? ""),
    args: Number(v.args ?? 0),
    body: String(v.body ?? "").trim(),
    note: optionalText(v.note, "The note", LIBRARY_LIMITS.note),
    version: v.version,
  };
  const problem = macroProblem(draft);
  if (problem) throw new TeamError(400, `\\${draft.name.slice(0, MACRO_LIMITS.name)}: ${problem}`);
  return draft;
}

function currentLibrary(ctx: TeamContext) {
  const macros = [...rowsAt(ctx).values()].map(
    (r): LibraryMacro => ({
      name: r.name,
      args: r.args,
      body: r.body,
      note: r.note,
      version: r.version,
      changedBy: r.by_name,
      changedAt: r.at,
    }),
  );
  return { body: { version: currentVersion(ctx), macros } };
}

const asDraft = (row: Row | undefined): Draft | null =>
  row && !row.removed ? { name: row.name, args: row.args, body: row.body, note: row.note } : null;

/** The newest versions first, each with what it changed. */
function versions(ctx: TeamContext): MacroVersion[] {
  const list: MacroVersion[] = [];
  const last = new Map<string, Row>();
  for (const row of ctx.sql.all<Row>(
    `SELECT * FROM library_macros ORDER BY version, name COLLATE NOCASE, name`,
  )) {
    if (list.at(-1)?.version !== row.version) {
      list.push({ version: row.version, at: row.at, by: row.by_name, changes: [] });
    }
    list.at(-1)!.changes.push({
      name: row.name,
      before: asDraft(last.get(row.name)),
      after: asDraft(row),
    });
    last.set(row.name, row);
  }
  return list
    .filter((v) => v.at >= oldest(ctx))
    .slice(-LIBRARY_LIMITS.versionsListed)
    .reverse();
}

type TemplateRow = {
  id: string;
  title: string;
  note: string;
  content: string;
  created_by: string;
  changed_by: string;
  changed_at: number;
};

function toTemplate(row: Omit<TemplateRow, "content">): TeamTemplate {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    createdBy: row.created_by,
    changedBy: row.changed_by,
    changedAt: row.changed_at,
  };
}

function findTemplate(ctx: TeamContext, id: string): TemplateRow {
  const row = ctx.sql.all<TemplateRow>(`SELECT * FROM library_templates WHERE id = ?`, id)[0];
  if (!row) throw new TeamError(404, "That template is not in the library any more.");
  return row;
}

function templateText(value: unknown): string {
  const content = typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
  if (!content) throw new TeamError(400, "The template is empty.");
  if (content.length > LIBRARY_LIMITS.templateText) {
    throw new TeamError(
      413,
      `A template can be ${LIBRARY_LIMITS.templateText.toLocaleString("en")} characters at most.`,
    );
  }
  return `${content}\n`;
}

const TEMPLATE = /^library\/templates\/(p[a-f0-9]{20})$/;

const routes: Route[] = [
  {
    method: "GET",
    path: /^library\/macros$/,
    can: "library.read",
    run: ({ ctx }) => currentLibrary(ctx),
  },
  {
    // One or many macros, saved together as one version.
    method: "POST",
    path: /^library\/macros$/,
    can: "library.write",
    run({ ctx, body }, actor) {
      const list = Array.isArray(body.macros) ? body.macros : [];
      if (list.length === 0) throw new TeamError(400, "There is no macro to save.");
      if (list.length > MACRO_LIMITS.count) throw new TeamError(400, "That is too many macros at once.");
      const now = rowsAt(ctx);
      const drafts = new Map<string, Draft>();
      for (const item of list) {
        const { version, ...draft } = readDraft(item);
        // `version` is what the person was looking at; nothing means a new macro.
        const seen = now.get(draft.name);
        if ((version ?? 0) !== (seen?.version ?? 0)) {
          throw new TeamError(
            409,
            seen
              ? `\\${draft.name} was changed by ${seen.by_name} in the meantime. Look at it again before you save.`
              : `\\${draft.name} was deleted in the meantime.`,
          );
        }
        drafts.set(draft.name, draft);
      }
      change(ctx, actor, drafts);
      return currentLibrary(ctx);
    },
  },
  {
    method: "DELETE",
    path: /^library\/macros\/([a-zA-Z]+)$/,
    can: "library.write",
    run({ ctx, params }, actor) {
      if (!rowsAt(ctx).has(params[0]!)) throw new TeamError(404, "That macro is not in the library.");
      change(ctx, actor, new Map([[params[0]!, null]]));
      return currentLibrary(ctx);
    },
  },
  {
    method: "GET",
    path: /^library\/versions$/,
    can: "library.read",
    run: ({ ctx }) => ({ body: { versions: versions(ctx) } }),
  },
  {
    // Going back is a new version too, so it can be undone the same way.
    method: "POST",
    path: /^library\/versions\/(\d{1,9})\/restore$/,
    can: "library.write",
    run({ ctx, params }, actor) {
      const version = Number(params[0]);
      const known = ctx.sql.all(
        `SELECT 1 FROM library_macros WHERE version = ? AND at >= ? LIMIT 1`,
        version,
        oldest(ctx),
      );
      if (known.length === 0) throw new TeamError(404, "That version is no longer kept.");
      const then = rowsAt(ctx, version);
      const names = new Set([...rowsAt(ctx).keys(), ...then.keys()]);
      change(ctx, actor, new Map([...names].map((name) => [name, asDraft(then.get(name))])), version);
      return currentLibrary(ctx);
    },
  },
  {
    method: "GET",
    path: /^library\/templates$/,
    can: "library.read",
    run: ({ ctx }) => ({
      body: {
        templates: ctx.sql
          .all<Omit<TemplateRow, "content">>(
            `SELECT id, title, note, created_by, changed_by, changed_at FROM library_templates
             ORDER BY title COLLATE NOCASE, id`,
          )
          .map(toTemplate),
      },
    }),
  },
  {
    method: "GET",
    path: TEMPLATE,
    can: "library.read",
    run({ ctx, params }) {
      const row = findTemplate(ctx, params[0]!);
      return { body: { template: toTemplate(row), content: row.content } };
    },
  },
  {
    method: "POST",
    path: /^library\/templates$/,
    can: "library.write",
    run({ ctx, body }, actor) {
      const row = {
        id: newId("p"),
        title: text(body.title, "The title", LIBRARY_LIMITS.templateTitle),
        note: optionalText(body.note, "The note", LIBRARY_LIMITS.note),
        content: templateText(body.content),
        created_by: actor.name,
        changed_by: actor.name,
        changed_at: ctx.now(),
      };
      const { n } = ctx.sql.all<{ n: number }>(`SELECT COUNT(*) AS n FROM library_templates`)[0]!;
      if (n >= LIBRARY_LIMITS.templates) {
        throw new TeamError(409, `A team can have ${LIBRARY_LIMITS.templates} templates at most.`);
      }
      ctx.sql.run(
        `INSERT INTO library_templates (id, title, note, content, created_by, changed_by, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ...Object.values(row),
      );
      ctx.record(actor, { action: "library.template_added", target: row.id, detail: { title: row.title } });
      return { status: 201, body: { template: toTemplate(row) } };
    },
  },
  {
    method: "PATCH",
    path: TEMPLATE,
    can: "library.write",
    run({ ctx, params, body }, actor) {
      const row = findTemplate(ctx, params[0]!);
      // The page sends the date it read, so two people don't undo each other's work.
      if (body.changedAt !== undefined && body.changedAt !== row.changed_at) {
        throw new TeamError(409, `${row.changed_by} changed this template in the meantime. Open it again.`);
      }
      const title =
        body.title === undefined ? row.title : text(body.title, "The title", LIBRARY_LIMITS.templateTitle);
      const note =
        body.note === undefined ? row.note : optionalText(body.note, "The note", LIBRARY_LIMITS.note);
      const content = body.content === undefined ? row.content : templateText(body.content);
      ctx.sql.run(
        `UPDATE library_templates SET title = ?, note = ?, content = ?, changed_by = ?, changed_at = ?
         WHERE id = ?`,
        title,
        note,
        content,
        actor.name,
        ctx.now(),
        row.id,
      );
      ctx.record(actor, { action: "library.template_changed", target: row.id, detail: { title } });
      return { body: { template: toTemplate(findTemplate(ctx, row.id)) } };
    },
  },
  {
    method: "DELETE",
    path: TEMPLATE,
    can: "library.write",
    run({ ctx, params }, actor) {
      const { id, title } = findTemplate(ctx, params[0]!);
      ctx.sql.run(`DELETE FROM library_templates WHERE id = ?`, id);
      ctx.record(actor, { action: "library.template_removed", target: id, detail: { title } });
      return { body: { ok: true } };
    },
  },
];

export const library: TeamFeature = {
  name: "library",
  schema: SCHEMA,
  routes,
  exportData: (ctx) => ({
    "macros.json": [...rowsAt(ctx).values()].map(({ name, args, body, note }) => ({ name, args, body, note })),
    "templates.json": ctx.sql.all(`SELECT title, note, content FROM library_templates ORDER BY title, id`),
  }),
};
