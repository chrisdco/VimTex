// Writes every note the token can read to notes/. Needs Node 20 or later, and nothing else.
import fs from "node:fs";

const { VIMTEX_TEAM: team, VIMTEX_TOKEN: token } = process.env;
if (!team || !token) throw new Error("Set VIMTEX_TEAM and VIMTEX_TOKEN.");

async function get(path) {
  const res = await fetch(team.replace(/\/$/, "") + path, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 1000 * Number(res.headers.get("retry-after") ?? 60)));
    return get(path);
  }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `Answered ${res.status}`);
  return body;
}

const { rooms } = await get("/rooms");
fs.mkdirSync("notes", { recursive: true });
let failed = 0;
for (const { id } of rooms) {
  try {
    const { title, text } = await get(`/rooms/${id}/text`);
    const slug = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60);
    const name = `${slug || "note"}-${id}.tex`;
    fs.writeFileSync(`notes/${name}`, text);
    // The title changed: the note has a new file, so the old one goes.
    for (const old of fs.readdirSync("notes")) {
      if (old.endsWith(`-${id}.tex`) && old !== name) fs.rmSync(`notes/${old}`);
    }
  } catch (err) {
    failed += 1;
    console.error(`${id}: ${err.message} Its file is unchanged.`);
  }
}
console.log(`${rooms.length - failed} of ${rooms.length} notes read.`);
if (failed > 0) process.exitCode = 1;
