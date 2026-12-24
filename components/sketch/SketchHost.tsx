"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import "./sketch.css";
import { ToolLabel } from "@/components/SidePanelHeader";
import { findEditor } from "@/lib/live-panes";
import { sketchIdOf } from "@/lib/sketch";
import {
  canEditSketches,
  onOpenSketch,
  openSketch,
  sketchStore,
  subscribeSketches,
} from "@/lib/sketch-store";

const SketchEditor = dynamic(() => import("./SketchEditor"), { ssr: false });

export function AddSketchButton() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const update = () => setCan(canEditSketches());
    update();
    return subscribeSketches(update);
  }, []);
  if (!can) return null;
  return (
    <button
      type="button"
      className="vt-sketch-add"
      aria-label="Add a sketch"
      onClick={() => openSketch(null)}
    >
      <ToolLabel full="Add a sketch" short="Sketch" />
    </button>
  );
}

/** Loads the drawing window the first time a sketch is opened. */
export function SketchHost() {
  const [id, setId] = useState<string | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(
    () =>
      onOpenSketch((request) => {
        const store = sketchStore();
        if (!store) return;
        setProblem("");
        if (request.id) return setId(store.readOnly ? null : request.id);
        const view = findEditor();
        const caret = view?.state.selection.main.head ?? null;
        // On a sketch's own line, this opens that sketch.
        const here =
          view && caret !== null
            ? sketchIdOf(view.state.doc.lineAt(caret).text)
            : null;
        if (here && !store.readOnly) return setId(here);
        const added = store.insert(caret);
        if ("id" in added) setId(added.id);
        else setProblem(added.problem);
      }),
    [],
  );

  useEffect(() => {
    if (!problem) return;
    const timer = window.setTimeout(() => setProblem(""), 6_000);
    return () => window.clearTimeout(timer);
  }, [problem]);

  return (
    <>
      {id ? <SketchEditor key={id} id={id} onClose={() => setId(null)} /> : null}
      {problem ? (
        <p role="status" className="vt-sketch-problem">
          {problem}
        </p>
      ) : null}
    </>
  );
}
