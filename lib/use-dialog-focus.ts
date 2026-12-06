"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      !el.closest("[inert],[aria-hidden='true']") &&
      el.getClientRects().length > 0,
  );
}

function initialTarget(panel: HTMLElement): HTMLElement {
  const target =
    panel.querySelector<HTMLElement>("[autofocus],[data-autofocus]") ??
    focusables(panel)[0] ??
    panel;
  if (target === panel && !panel.hasAttribute("tabindex")) {
    panel.setAttribute("tabindex", "-1");
  }
  return target;
}

/**
 * Keyboard focus for modal dialogs: moves focus inside on open (unless the
 * dialog already focused something itself), keeps Tab / Shift+Tab inside the
 * panel, and returns focus to the opener on close.
 */
export function useDialogFocus(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // The panel is mounted by the time this effect runs; keep it for cleanup,
    // when it may still be animating out.
    const panelAtOpen = panelRef.current;

    const raf = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      initialTarget(panel).focus({ preventScroll: true });
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = focusables(panel);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);

    // Something behind the dialog (e.g. the editor remounting) can grab focus
    // while it is open. Pull it back, but leave other overlays (menus,
    // listboxes, nested dialogs portaled elsewhere) alone.
    const onFocusIn = (e: FocusEvent) => {
      const panel = panelRef.current;
      const target = e.target;
      if (!panel || !(target instanceof Element) || panel.contains(target)) {
        return;
      }
      if (target.closest("[role=dialog],[role=menu],[role=listbox]")) return;
      initialTarget(panel).focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn);

    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn);
      const active = document.activeElement;
      const focusLost =
        !active ||
        active === document.body ||
        !!panelAtOpen?.contains(active);
      if (focusLost && previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, panelRef]);
}
