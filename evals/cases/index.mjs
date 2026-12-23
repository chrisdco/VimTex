import { editing } from "./editing.mjs";
import { hard } from "./hard.mjs";
import { restraint } from "./restraint.mjs";

export const CASES = [...editing, ...restraint, ...hard];
export const caseById = new Map(CASES.map((c) => [c.id, c]));
