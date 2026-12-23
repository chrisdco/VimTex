"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLiveSession } from "@/components/live/use-live-session";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import {
  equationAtOffset,
  equationBox,
  equationFromEvent,
  equationsOf,
  findEditor,
  firstEquation,
  glideTo,
  readingOffset,
  textOf,
} from "@/lib/live-panes";
import type { LiveSession } from "@/lib/live-session";
import { notify } from "@/lib/toasts";
import { subscribeLiveAction } from "@/lib/ui-events";

/** Scroll events this soon after a wheel, touch or key are the person's own. */
const INTENT_MS = 700;
const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

function paneOf(target: EventTarget | null): "editor" | "preview" | null {
  if (!(target instanceof Element)) return null;
  if (target.closest("main .cm-editor")) return "editor";
  if (target.closest(".latex-preview")) return "preview";
  return null;
}

function isInDialog(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("[role=dialog],[role=alertdialog],[role=menu]") !== null
  );
}

/** Tell the session where this person is, and stop following when they act. */
function useOwnActivity(session: LiveSession | null): void {
  const workspace = useWorkspace();
  useEffect(() => {
    if (!session || !workspace) return;
    let intentUntil = 0;
    let intentPane: "editor" | "preview" | null = null;

    const intend = (event: Event) => {
      const pane = paneOf(event.target);
      if (!pane) return;
      intentPane = pane;
      intentUntil = performance.now() + INTENT_MS;
    };
    const onScroll = (event: Event) => {
      const pane = paneOf(event.target);
      if (!pane || pane !== intentPane) return;
      if (performance.now() > intentUntil) return;
      // A flick keeps scrolling after the finger lifts.
      intentUntil = performance.now() + INTENT_MS;
      session.stopFollowing();
      const offset = readingOffset(pane);
      if (offset !== null) session.setPlace(offset, "scroll");
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Dialogs and menus use Escape to close themselves.
        if (event.defaultPrevented || isInDialog(event.target)) return;
        session.stopFollowing();
        return;
      }
      if (MODIFIERS.has(event.key)) return;
      const pane = paneOf(event.target);
      if (!pane) return;
      const mod = event.ctrlKey || event.metaKey;
      // Palette, preferences, copy and the view shortcuts are not typing.
      if (mod && (event.shiftKey || "kc,".includes(event.key.toLowerCase()))) {
        return;
      }
      if (pane === "editor") session.stopFollowing();
      else if (SCROLL_KEYS.has(event.key)) intend(event);
    };

    // Caret moves, typing, paste, snippets and accepted AI edits.
    const onCaret = () => {
      const view = findEditor();
      if (!view?.hasFocus) return;
      session.setPlace(view.state.selection.main.head, "caret");
    };
    const onEdit = (_event: unknown, transaction: { local: boolean }) => {
      if (!transaction.local) return;
      session.stopFollowing();
      requestAnimationFrame(onCaret);
    };

    const quiet = { passive: true, capture: true } as const;
    document.addEventListener("wheel", intend, quiet);
    document.addEventListener("touchmove", intend, quiet);
    document.addEventListener("pointerdown", intend, quiet);
    document.addEventListener("scroll", onScroll, quiet);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("selectionchange", onCaret);
    workspace.ytext.observe(onEdit);
    return () => {
      document.removeEventListener("wheel", intend, quiet);
      document.removeEventListener("touchmove", intend, quiet);
      document.removeEventListener("pointerdown", intend, quiet);
      document.removeEventListener("scroll", onScroll, quiet);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("selectionchange", onCaret);
      workspace.ytext.unobserve(onEdit);
    };
  }, [session, workspace]);
}

/** Alt + click on an equation points at it from anywhere, at any time. */
function usePointClicks(session: LiveSession | null, pointMode: boolean): void {
  useEffect(() => {
    if (!session) return;
    const wants = (event: MouseEvent) =>
      event.button === 0 && (pointMode || event.altKey);
    const onClick = (event: MouseEvent) => {
      if (!wants(event)) return;
      const index = equationFromEvent(event);
      if (index < 0) return;
      // Before the preview's own click, which copies the equation.
      event.preventDefault();
      event.stopPropagation();
      pointAt(session, index);
    };
    const onMouseDown = (event: MouseEvent) => {
      // Keep the caret where it is.
      if (wants(event) && equationFromEvent(event) >= 0) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("mousedown", onMouseDown, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("mousedown", onMouseDown, true);
    };
  }, [session, pointMode]);
}

function pointAt(session: LiveSession, index: number): void {
  const view = findEditor();
  const range = view && equationsOf(textOf(view))[index];
  if (range) session.point(range.from);
}

type Ring = {
  key: string;
  index: number;
  label: string;
  color: string;
  quiet?: boolean;
};

/** Rings follow their equations as the panes scroll and the text changes. */
function Rings({ rings, onShow }: { rings: Ring[]; onShow: (i: number) => void }) {
  const hosts = useRef(new Map<string, HTMLDivElement>());
  const [hidden, setHidden] = useState<Record<string, "above" | "below">>({});

  useEffect(() => {
    if (rings.length === 0) return;
    let frame = 0;
    const place = () => {
      const next: Record<string, "above" | "below"> = {};
      for (const ring of rings) {
        const el = hosts.current.get(ring.key);
        const box = equationBox(ring.index);
        if (!el) continue;
        el.style.visibility = box?.visible ? "visible" : "hidden";
        if (!box) continue;
        const { top, left, width, height } = box.rect;
        el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
        el.style.width = `${Math.round(width)}px`;
        el.style.height = `${Math.round(height)}px`;
        if (!box.visible) next[ring.key] = top < 200 ? "above" : "below";
      }
      setHidden((prev) =>
        JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
      );
      frame = requestAnimationFrame(place);
    };
    frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [rings]);

  const away = rings.filter((ring) => !ring.quiet && hidden[ring.key]);
  return (
    <>
      {rings.map((ring) => (
        <div
          key={ring.key}
          ref={(el) => {
            if (el) hosts.current.set(ring.key, el);
            else hosts.current.delete(ring.key);
          }}
          className={ring.quiet ? "vt-live-ring vt-live-ring--quiet" : "vt-live-ring"}
          style={{ "--vt-live": ring.color, visibility: "hidden" } as CSSProperties}
          data-testid={ring.quiet ? "live-aim" : "live-pointer"}
          aria-hidden
        >
          <span className="vt-live-ring__name">{ring.label}</span>
        </div>
      ))}
      {away.length > 0 ? (
        <div className="vt-live-away">
          {away.map((ring) => (
            <button
              key={ring.key}
              type="button"
              className="vt-live-away__btn"
              style={{ "--vt-live": ring.color } as CSSProperties}
              onClick={() => onShow(ring.index)}
            >
              <span className="vt-live-dot" aria-hidden />
              {ring.label} is pointing further{" "}
              {hidden[ring.key] === "above" ? "up" : "down"}. <b>Show</b>
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** Choose an equation with the arrow keys and press Enter to point at it. */
function PointBar({
  session,
  aim,
  setAim,
}: {
  session: LiveSession;
  aim: number;
  setAim: (index: number) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const view = findEditor();
  const count = view ? equationsOf(textOf(view)).length : 0;

  useEffect(() => {
    const before = document.activeElement;
    barRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <div
      ref={barRef}
      className="vt-live-bar vt-live-bar--point"
      role="group"
      tabIndex={-1}
      aria-label="Point at an equation"
      onKeyDown={(event) => {
        const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[
          event.key
        ];
        if (by && count > 0) {
          event.preventDefault();
          const next = Math.max(0, Math.min(aim + by, count - 1));
          setAim(next);
          showEquation(next);
        } else if (event.key === "Enter" && event.target === barRef.current) {
          event.preventDefault();
          if (aim >= 0) pointAt(session, aim);
        } else if (event.key === "Escape") {
          event.preventDefault();
          session.setPointMode(false);
        }
      }}
    >
      <span className="vt-live-bar__text">
        {count === 0 ? (
          "This note has no equations to point at yet."
        ) : (
          <>
            <span className="vt-live-coarse">Tap an equation to point at it.</span>
            <span className="vt-live-fine">
              Click an equation, or use the arrow keys and Enter.
            </span>
            <span className="sr-only" aria-live="polite">
              Equation {aim + 1} of {count}
            </span>
          </>
        )}
      </span>
      <button
        type="button"
        className="vt-live-btn"
        onClick={() => session.setPointMode(false)}
      >
        Done
      </button>
    </div>
  );
}

function showEquation(index: number): void {
  const view = findEditor();
  const range = view && equationsOf(textOf(view))[index];
  if (range) glideTo(() => ({ offset: range.from, kind: "caret" }));
}

/**
 * Follow, present and point for the current room: the bar under the header,
 * the thin border, the invitation and the rings. Renders nothing until used.
 */
export function LiveFollow() {
  const { session, live, readOnly } = useLiveSession();
  const { following, invite, pointMode } = live;
  const [aim, setAim] = useState(-1);

  useOwnActivity(session);
  usePointClicks(session, pointMode);

  useEffect(() => session?.onNotice((text) => notify.info(text)), [session]);

  useEffect(() => {
    if (!session) return;
    return subscribeLiveAction((action) => {
      if (action === "present") {
        if (readOnly) notify.info("View-only guests can follow, not present.");
        else session.startPresenting();
        return;
      }
      // The palette hands focus back as it closes; take it after that.
      setTimeout(() => session.setPointMode(true), 120);
    });
  }, [session, readOnly]);

  useEffect(() => {
    if (pointMode) setAim(firstEquation());
  }, [pointMode]);

  const followId = following?.id ?? null;
  useEffect(() => {
    if (!session || followId === null) return;
    let cancel = () => {};
    let last = "";
    const move = () => {
      const target = session.getTarget();
      const key = JSON.stringify(target);
      if (!target || key === last) return;
      last = key;
      cancel();
      cancel = glideTo(session.getTarget.bind(session));
    };
    // Panes change size with the window, the chat panel and Live/Split view.
    const again = () => {
      last = "";
      move();
    };
    move();
    const off = session.onMove(move);
    window.addEventListener("resize", again);
    return () => {
      cancel();
      off();
      window.removeEventListener("resize", again);
    };
  }, [session, followId]);

  if (!session) return null;

  const text = findEditorText();
  const pointed = live.pointers.map((pointer) => ({
    ...pointer,
    index: pointer.offset === null ? -1 : equationAtOffset(text, pointer.offset),
  }));
  const rings: Ring[] = pointed
    .filter(({ index }) => index >= 0)
    .map(({ id, n, index, name, color, self }) => ({
      key: `${id}-${n}`,
      index,
      label: self ? "You" : name,
      color,
    }));
  if (pointMode && aim >= 0) {
    rings.push({
      key: "aim",
      index: aim,
      label: "",
      color: "var(--focus)",
      quiet: true,
    });
  }
  const spoken = pointed
    .filter(({ self, index }) => !self && index >= 0)
    .map(({ name, index }) => `${name} is pointing at equation ${index + 1}.`)
    .join(" ");
  const total = live.others;
  const count = live.followers.length;

  return (
    <>
      {pointMode ? (
        <PointBar session={session} aim={aim} setAim={setAim} />
      ) : null}

      {following ? (
        <div
          className="vt-live-bar"
          style={{ "--vt-live": following.color } as CSSProperties}
        >
          <span className="vt-live-dot" aria-hidden />
          <span className="vt-live-bar__text" role="status">
            {following.away
              ? `Waiting for ${following.name} to come back.`
              : `Following ${following.name}${
                  following.via ? `, who follows ${following.via}` : ""
                }.`}
          </span>
          <button
            type="button"
            className="vt-live-btn"
            onClick={() => session.stopFollowing()}
          >
            Stop
          </button>
        </div>
      ) : null}

      {live.presenting ? (
        <div className="vt-live-bar">
          <span className="vt-live-dot" aria-hidden />
          <span className="vt-live-bar__text" role="status">
            {total === 0
              ? "Presenting. Nobody else is here yet."
              : `Presenting. ${count} of ${total} following.`}
          </span>
          {pointMode ? null : (
            <button
              type="button"
              className="vt-live-btn"
              onClick={() => session.setPointMode(true)}
            >
              Point
            </button>
          )}
          <button
            type="button"
            className="vt-live-btn"
            onClick={() => session.stopPresenting()}
          >
            Stop
          </button>
        </div>
      ) : null}

      {following ? (
        <div
          className="vt-live-frame"
          style={{ "--vt-live": following.color } as CSSProperties}
          aria-hidden
        />
      ) : null}

      <div role="status" className="vt-live-invite-host">
        {invite ? (
          <div
            className="vt-live-invite"
            style={{ "--vt-live": invite.color } as CSSProperties}
          >
            <p>
              <span className="vt-live-dot" aria-hidden />
              <span>
                <b>{invite.name}</b> asks everyone to follow along.
              </span>
            </p>
            <div className="vt-live-invite__actions">
              <button
                type="button"
                className="vt-live-btn"
                onClick={() => session.dismissInvite()}
              >
                Not now
              </button>
              <button
                type="button"
                className="vt-live-btn vt-live-btn--solid"
                onClick={() => session.acceptInvite()}
              >
                Follow
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <Rings rings={rings} onShow={showEquation} />
      <p className="sr-only" role="status">
        {spoken}
      </p>
    </>
  );
}

function findEditorText(): string {
  const view = findEditor();
  return view ? textOf(view) : "";
}
