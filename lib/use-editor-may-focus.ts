"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * Whether the editor may take keyboard focus when it appears. It loads after
 * the buttons around it, so by then someone may already be using one of them.
 * Opening a room or switching the editor mode starts the wait again.
 */
export function useEditorMayFocus(
  ready: boolean,
  roomId: string | null,
  editorMode: string,
): () => boolean {
  const usedSince = useRef(false);

  useEffect(() => {
    usedSince.current = false;
    const onUse = () => {
      usedSince.current = true;
    };
    window.addEventListener("pointerdown", onUse, true);
    window.addEventListener("keydown", onUse, true);
    return () => {
      window.removeEventListener("pointerdown", onUse, true);
      window.removeEventListener("keydown", onUse, true);
    };
  }, [ready, roomId, editorMode]);

  return useCallback(() => {
    const active = document.activeElement;
    return !usedSince.current || !active || active === document.body;
  }, []);
}
