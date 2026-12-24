"use client";

import { createContext, useContext, type ReactNode } from "react";
import { matchesSetting } from "@/lib/prefs-backup";

/** The text typed in "Find a setting"; empty when not searching. */
const PrefSearchContext = createContext("");
export const PrefSearchProvider = PrefSearchContext.Provider;

export function usePrefMatch(...text: string[]): boolean {
  return matchesSetting(useContext(PrefSearchContext), ...text);
}

/** For blocks that are not a PrefRow: hides them when they do not match. */
export function PrefMatch({
  text,
  children,
}: {
  text: string;
  children: ReactNode;
}) {
  return usePrefMatch(text) ? (
    <div className="vt-pref-row">{children}</div>
  ) : null;
}

export function PrefSearchInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="search"
      className="vt-prefs-search"
      placeholder="Find a setting"
      aria-label="Find a setting"
      autoComplete="off"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        // Escape clears the search first; a second press closes the dialog.
        if (e.key === "Escape" && value) {
          e.preventDefault();
          e.stopPropagation();
          onChange("");
        }
      }}
    />
  );
}
