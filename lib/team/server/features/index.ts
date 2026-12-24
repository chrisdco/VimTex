import type { TeamFeature } from "../types.ts";
import { guests } from "./guests.ts";
import { handouts } from "./handouts.ts";
import { linkRules } from "./link-rules.ts";
import { passkeys } from "./passkeys.ts";
import { deletion } from "./deletion.ts";
import { exporting } from "./export.ts";
import { library } from "./library.ts";
import { people } from "./people.ts";
import { retention } from "./retention.ts";
import { rooms } from "./rooms.ts";
import { noteSearch } from "./search.ts";
import { signin } from "./signin.ts";
import { sso } from "./sso.ts";
import { team } from "./team.ts";
import { mcp } from "./mcp.ts";
import { tokens } from "./tokens.ts";
import { webhooks } from "./webhooks.ts";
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
  library,
  handouts,
  guests,
  linkRules,
  tokens,
  webhooks,
  mcp,
  signin,
  passkeys,
  sso,
  usage,
  noteSearch,
  trash,
  retention,
  exporting,
  deletion,
];
