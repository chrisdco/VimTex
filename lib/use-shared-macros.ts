import { useSyncExternalStore } from "react";
import type { MacroSet } from "./macros";
import { sharedMacros, subscribeSharedMacros } from "./shared-macros";

const NONE: MacroSet = new Map();

/** Draws the component again when the shared macros change. */
export function useSharedMacros(): MacroSet {
  return useSyncExternalStore(subscribeSharedMacros, sharedMacros, () => NONE);
}
