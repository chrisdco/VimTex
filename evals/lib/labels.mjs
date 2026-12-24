import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const folder = new URL("../labels/", import.meta.url);
const fileFor = (runName) => new URL(`${runName.replace(/[^a-zA-Z0-9._-]+/g, "-")}.json`, folder);

/** { "case-id#1": { human: "pass" | "fail", note } } */
export function loadLabels(runName) {
  const file = fileFor(runName);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

export function saveLabels(runName, labels) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(fileFor(runName), JSON.stringify(labels, null, 2));
}
