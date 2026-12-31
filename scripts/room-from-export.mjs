// Reads the room database that `cf durable-objects export` downloads, and writes
// the note and every saved version as text. LAUNCH.md has the steps.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import * as Y from "yjs";

function noteText(update) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(update));
  return doc.getText("codemirror").toString();
}

export function readRoom(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    if (!tables.some((t) => t.name === "yjs_state")) {
      throw new Error("This file is not a VimTex room.");
    }
    const live = db.prepare("SELECT update_blob, updated_at FROM yjs_state WHERE id = 1").get();
    const versions = db
      .prepare("SELECT label, created_at, update_blob FROM snapshots ORDER BY created_at")
      .all();
    return {
      note: live ? { text: noteText(live.update_blob), at: live.updated_at } : null,
      versions: versions.map((v) => ({ label: v.label, at: v.created_at, text: noteText(v.update_blob) })),
    };
  } finally {
    db.close();
  }
}

const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replaceAll(":", "-");
const safe = (label) => label.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 40) || "version";

export function writeRoom(file, folder) {
  const { note, versions } = readRoom(file);
  if (!note && versions.length === 0) return [];
  // Never over an earlier recovery.
  fs.mkdirSync(folder);
  const files = [
    ...(note ? [["note.tex", note.text]] : []),
    ...versions.map((v, i) => [
      `version-${String(i + 1).padStart(3, "0")}-${stamp(v.at)}-${safe(v.label)}.tex`,
      v.text,
    ]),
  ];
  for (const [name, text] of files) fs.writeFileSync(path.join(folder, name), text);
  return files.map(([name]) => name);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: npm run room:read -- room.sqlite");
    process.exit(1);
  }
  const folder = `${file.replace(/\.sqlite$/, "")}-text`;
  try {
    const names = writeRoom(file, folder);
    if (names.length === 0) {
      console.error("The room was empty at that time. Try an earlier one.");
      process.exit(1);
    }
    console.log(`${names.length} file${names.length === 1 ? "" : "s"} in ${folder}`);
  } catch (err) {
    console.error(err.code === "EEXIST" ? `${folder} is already there. Move it away first.` : err.message);
    process.exit(1);
  }
}
