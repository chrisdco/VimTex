import type { TeamFeature } from "../types.ts";
import { deletion } from "./deletion.ts";
import { exporting } from "./export.ts";
import { people } from "./people.ts";
import { retention } from "./retention.ts";
import { rooms } from "./rooms.ts";
import { team } from "./team.ts";
import { trash } from "./trash.ts";
import { usage } from "./usage.ts";

/**
 * Everything a team can do, one module per feature. A feature brings its own
 * tables, routes, reactions and jobs, so adding or dropping one is one line.
 */
export const FEATURES: TeamFeature[] = [
  team,
  people,
  rooms,
  usage,
  trash,
  retention,
  exporting,
  deletion,
];
