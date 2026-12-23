"use client";

import { useSyncExternalStore } from "react";

/** Studio Live view at a readable width. Off unless someone turns it on. */
export const READING_WIDTH_KEY = "vimtex:readingWidth";
const READING_WIDTH_EVENT = "vimtex:reading-width";

export function loadReadingWidth(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(READING_WIDTH_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveReadingWidth(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(READING_WIDTH_KEY, "1");
    else localStorage.removeItem(READING_WIDTH_KEY);
  } catch {
    // Quota or private browsing: ignore.
  }
  window.dispatchEvent(new Event(READING_WIDTH_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(READING_WIDTH_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(READING_WIDTH_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useReadingWidth(): boolean {
  return useSyncExternalStore(subscribe, loadReadingWidth, () => false);
}
