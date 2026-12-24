"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  SKETCH_COLOURS,
  SKETCH_HEIGHT,
  SKETCH_WIDTH,
  strokeHit,
  strokePath,
  thinPoints,
} from "@/lib/sketch";
import {
  sketchStore,
  subscribeSketches,
  type KeyedStroke,
} from "@/lib/sketch-store";

const ERASER_REACH = 14;

export default function SketchEditor({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const [store] = useState(sketchStore);
  const dialog = useRef<HTMLDialogElement>(null);
  const undo = useRef<ReturnType<NonNullable<typeof store>["undoManager"]> | null>(null);
  const [strokes, setStrokes] = useState<KeyedStroke[]>(
    () => store?.strokes(id) ?? [],
  );
  /** 0–2 is a pen colour; null is the eraser. */
  const [colour, setColour] = useState<number | null>(0);
  const [line, setLine] = useState<number[]>([]);
  const drawing = useRef<{ pointer: number; points: number[] } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [problem, setProblem] = useState("");
  const [deleted, setDeleted] = useState(false);

  useEffect(() => {
    if (!store) return;
    const manager = store.undoManager();
    undo.current = manager;
    const update = () => {
      if (sketchStore() !== store) return onClose();
      setStrokes(store.strokes(id));
    };
    const count = () => setCanUndo(manager.undoStack.length > 0);
    manager.on("stack-item-added", count);
    manager.on("stack-item-popped", count);
    const stop = subscribeSketches(update);
    return () => {
      stop();
      manager.destroy();
    };
  }, [store, id, onClose]);

  useEffect(() => {
    if (!store) return;
    const check = () => setDeleted(!store.inNote(id));
    check();
    return store.onNoteChange(check);
  }, [store, id]);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const place = (event: PointerEvent<SVGSVGElement>, at = event.nativeEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    return [
      ((at.clientX - box.left) / box.width) * SKETCH_WIDTH,
      ((at.clientY - box.top) / box.height) * SKETCH_HEIGHT,
    ] as const;
  };

  const erase = (x: number, y: number) =>
    store?.erase(
      store
        .strokes(id)
        .filter((stroke) => strokeHit(stroke, x, y, ERASER_REACH))
        .map((stroke) => stroke.key),
    );

  const down = (event: PointerEvent<SVGSVGElement>) => {
    // One pointer at a time, so a resting palm does not join in.
    if (drawing.current || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const [x, y] = place(event);
    drawing.current = { pointer: event.pointerId, points: [x, y] };
    setProblem("");
    if (colour === null) erase(x, y);
    else setLine([x, y]);
  };

  const move = (event: PointerEvent<SVGSVGElement>) => {
    const now = drawing.current;
    if (now?.pointer !== event.pointerId) return;
    const all = event.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const at of all.length ? all : [event.nativeEvent]) {
      const [x, y] = place(event, at);
      if (colour === null) erase(x, y);
      else now.points.push(x, y);
    }
    if (colour !== null) setLine([...now.points]);
  };

  const finish = (event: PointerEvent<SVGSVGElement>) => {
    const now = drawing.current;
    if (now?.pointer !== event.pointerId) return;
    drawing.current = null;
    setLine([]);
    if (colour === null || event.type === "pointercancel") return;
    setProblem(store?.add(id, { c: colour, p: thinPoints(now.points) }) ?? "");
  };

  return (
    <dialog
      ref={dialog}
      className="vt-sketch-dialog"
      aria-label="Sketch"
      onClose={onClose}
      onKeyDown={(event) => {
        // The note's own keys must not hear these.
        event.stopPropagation();
        if (event.key.toLowerCase() !== "z" || !(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        undo.current?.undo();
      }}
    >
      <div className="vt-sketch-tools" role="toolbar" aria-label="Drawing tools">
        {SKETCH_COLOURS.map(({ name, stroke }, i) => (
          <button
            key={name}
            type="button"
            className="vt-sketch-pen"
            aria-label={`${name} pen`}
            title={`${name} pen`}
            aria-pressed={colour === i}
            onClick={() => setColour(i)}
          >
            <span style={{ background: stroke }} />
          </button>
        ))}
        <button
          type="button"
          aria-pressed={colour === null}
          onClick={() => setColour(null)}
        >
          Eraser
        </button>
        <button
          type="button"
          disabled={!canUndo}
          onClick={() => undo.current?.undo()}
        >
          Undo
        </button>
        <button
          type="button"
          className="vt-sketch-done"
          onClick={() => dialog.current?.close()}
        >
          Done
        </button>
      </div>
      <svg
        className="vt-sketch-canvas"
        data-eraser={colour === null || undefined}
        viewBox={`0 0 ${SKETCH_WIDTH} ${SKETCH_HEIGHT}`}
        fill="none"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        role="img"
        aria-label="Drawing area"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        {strokes.map(({ key, c, p }) => (
          <path key={key} d={strokePath(p)} stroke={SKETCH_COLOURS[c]!.stroke} />
        ))}
        {line.length && colour !== null ? (
          <path d={strokePath(line)} stroke={SKETCH_COLOURS[colour]!.stroke} />
        ) : null}
      </svg>
      <p className="vt-sketch-note" role="status">
        {deleted
          ? "This sketch was deleted from the note, so your drawing will not show there."
          : problem || (strokes.length ? "" : "Draw with a finger, pen or mouse.")}
      </p>
      {deleted ? (
        <button
          type="button"
          className="vt-sketch-put-back"
          onClick={() => store?.putBack(id)}
        >
          Put it back at the end of the note
        </button>
      ) : null}
    </dialog>
  );
}
