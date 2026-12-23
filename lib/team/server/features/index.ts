import type { TeamFeature } from "../types.ts";
import { library } from "./library.ts";
import { people } from "./people.ts";
import { rooms } from "./rooms.ts";
import { team } from "./team.ts";

/**
 * Everything a team can do, one module per feature. A feature brings its own
 * tables, routes, reactions and jobs, so adding or dropping one is one line.
 */
export const FEATURES: TeamFeature[] = [team, people, rooms, library];
