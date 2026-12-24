/** Asks for a team page by page and puts it in one zip. Runs in the browser. */
import { toMarkdownMathFile, wrapAsOverleafDocument } from "../export.ts";
import { macrosInNote, macroSet, type Macro } from "../macros.ts";
import type { AuditEntry } from "./contract.ts";
import type { ExportedRoom, ExportPage, ExportStart } from "./data.ts";
import { ZipWriter } from "./zip.ts";

export type NoteFormat = "tex" | "md";

/** A title as a file name that Windows, macOS and Linux all accept. */
export function fileName(title: string): string {
  const safe = title.normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"/\\|?*\s]+/g, " ");
  // Cut by letters, not halves of an emoji. No dots at the start: those files are hidden.
  const clean = [...safe.replace(/^[. ]+/, "")].slice(0, 80).join("").replace(/[. ]+$/, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean}_` : clean || "Untitled";
}

function readme(team: string, at: Date, format: NoteFormat, rooms: (ExportedRoom & { file: string | null })[]): string {
  const missing = rooms.filter((room) => room.file === null);
  const note = format === "tex" ? "a LaTeX document you can compile" : "Markdown with $ math";
  return [
    `Everything in the team "${team}", as it was on ${at.toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    "",
    `notes/         one file per room: ${note}`,
    ...(format === "tex" ? ["               Drawings are left out of LaTeX. Export as Markdown to get them as pictures."] : []),
    "trash/         rooms that are in the team's trash",
    "rooms.json     every room, its file here, and a list of its saved versions",
    "people.json    names and roles",
    "macros.json    the team's shared macros; notes above already include the ones they use",
    "templates.json the team's templates",
    "handouts.json  what was handed out, to whom, and which room holds each copy",
    "team.json      the team's name and settings",
    "activity.json  the activity log, newest first",
    "",
    "Links, sign-ins and other secrets are left out on purpose. The text of older versions is not included.",
    ...(missing.length > 0
      ? ["", "These rooms could not be read, so their text is NOT in this file:", ...missing.map((r) => `- ${r.title} (${r.id}): ${r.problem}`)]
      : []),
    "",
  ].join("\n");
}

type Call = <T>(path: string, method?: "GET" | "POST") => Promise<T>;

/** One page that fails for a moment should not cost the other hundred. */
async function twice<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return ask();
  }
}

export async function exportTeam(
  call: Call,
  format: NoteFormat,
  onProgress: (done: number, total: number) => void,
  at = new Date(),
): Promise<{ file: Blob; rooms: number; missing: number }> {
  const start = await call<ExportStart>("/export", "POST");
  const teamMacros = macroSet((start.files["macros.json"] ?? []) as Macro[]);
  const zip = new ZipWriter();
  const names = new Set<string>();
  const rooms: (ExportedRoom & { file: string | null })[] = [];
  onProgress(0, start.rooms);

  for (let after: string | null = ""; after !== null; ) {
    const from: string = after;
    const page = await twice(() => call<ExportPage>(`/export/rooms?after=${encodeURIComponent(from)}`));
    for (const room of page.rooms) {
      let file: string | null = null;
      if (room.text !== null) {
        const base = `${room.inTrash ? "trash" : "notes"}/${fileName(room.title)}`;
        // Case is ignored, because some computers can't keep "Proof" next to "proof".
        for (let n = 1; file === null || names.has(file.toLowerCase()); n += 1) {
          file = `${base}${n > 1 ? ` ${n}` : ""}.${format}`;
        }
        names.add(file.toLowerCase());
        // As in the editor: what a note defines itself wins over the team's macros.
        const macros = new Map([...teamMacros, ...macroSet(macrosInNote(room.text))]);
        const note =
          format === "tex"
            ? wrapAsOverleafDocument(room.text, macros)
            : toMarkdownMathFile(room.text, macros, (id) => room.sketches?.[id] ?? []);
        zip.add(file, note, at);
      }
      // The text has its own file; keeping it here too would hold every note twice.
      rooms.push({ ...room, text: null, sketches: {}, file });
    }
    onProgress(rooms.length, start.rooms);
    after = page.next;
  }

  const activity: AuditEntry[] = [];
  for (let before: number | null = 0; before !== null; ) {
    const from: number = before;
    const page = await twice(() =>
      call<{ entries: AuditEntry[]; next: number | null }>(`/audit?limit=200${from ? `&before=${from}` : ""}`),
    );
    activity.push(...page.entries);
    before = page.next;
  }

  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  for (const [name, value] of Object.entries(start.files)) zip.add(name, json(value), at);
  zip.add(
    "rooms.json",
    json(
      rooms.map(({ id, title, file, inTrash, problem, versions }) => ({
        id,
        title,
        file,
        inTrash,
        ...(problem ? { problem } : {}),
        versions: versions.map((v) => ({ ...v, createdAt: new Date(v.createdAt).toISOString() })),
      })),
    ),
    at,
  );
  zip.add("activity.json", json(activity.map((e) => ({ ...e, at: new Date(e.at).toISOString() }))), at);
  zip.add("README.txt", readme(start.team, at, format, rooms), at);
  return { file: zip.finish(), rooms: rooms.length, missing: rooms.filter((r) => r.file === null).length };
}
