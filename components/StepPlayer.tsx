"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { downloadBlob } from "@/lib/equation-image";
import { checkNote } from "@/lib/check-steps/derivation";
import { findDerivations, type CaptionPart, type Step } from "@/lib/play-steps/find";
import { holdMs, markChange, sayMaths } from "@/lib/play-steps/line";
import { canSaveVideo, recordVideo } from "@/lib/play-steps/video";
import { renderMathToHtml } from "@/lib/render-note";
import { useDialogFocus } from "@/lib/use-dialog-focus";

/** Someone tabbing through the buttons expects Space to press the one they are on. */
const tabbedTo = (target: EventTarget | null) =>
  target instanceof HTMLButtonElement &&
  !target.matches(".vt-play__main") &&
  target.matches(":focus-visible");

const SPEEDS = [0.5, 1, 1.5, 2];

function freeze(note: string) {
  const slips = new Map(
    checkNote(note)
      .filter((m) => m.result === "differs")
      .map((m) => [`${m.display}:${m.row}`, m.words]),
  );
  return findDerivations(note).map((d) => ({
    key: d.key,
    steps: d.steps.map((step, i) => ({
      ...step,
      marked: i ? markChange(d.steps[i - 1]!.tex, step.tex) : null,
      slip: slips.get(`${step.display}:${step.row}`) ?? "",
    })),
  }));
}

const lineHtml = (step: Step, marked: string | null) => {
  if (marked) {
    const drawn = renderMathToHtml(marked, true);
    if (!drawn.error) return drawn.html;
  }
  return renderMathToHtml(step.tex, true).html;
};

const spokenCaption = (parts: CaptionPart[]) =>
  parts.map((p) => (p.math ? (sayMaths(p.text) ?? "") : p.text)).join("").trim();

function Caption({ parts }: { parts: CaptionPart[] }) {
  return parts.map((p, i) =>
    p.math ? (
      <span key={i} dangerouslySetInnerHTML={{ __html: renderMathToHtml(p.text, false).html }} />
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}

const subscribeVoices = (run: () => void) => {
  const synth = window.speechSynthesis;
  synth?.addEventListener?.("voiceschanged", run);
  return () => synth?.removeEventListener?.("voiceschanged", run);
};
const voiceCount = () => window.speechSynthesis?.getVoices().length ?? 0;

export function StepPlayer({ note, onClose }: { note: string; onClose: () => void }) {
  // A copy: someone typing must not move the line being shown.
  const [frozen, setFrozen] = useState(() => freeze(note));
  const [which, setWhich] = useState(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [aloud, setAloud] = useState(false);
  const canSpeak = useSyncExternalStore(subscribeVoices, voiceCount, () => 0) > 0;
  const panel = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLLIElement>(null);
  useDialogFocus(true, panel);

  const steps = useMemo(() => frozen[which]?.steps ?? [], [frozen, which]);
  const step = steps[at];
  const end = steps.length - 1;
  const running = playing && at < end;

  const live = useMemo(() => findDerivations(note), [note]);
  const changed = !live.some((d) => d.key === frozen[which]?.key);

  useEffect(() => {
    if (!step) onClose();
  }, [step, onClose]);

  useEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    line.current?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  }, [at, which, frozen]);

  // One effect for both, so a line never leaves while it is being read out.
  useEffect(() => {
    if (!step) return;
    const words = spokenCaption(step.caption);
    let timer = 0;
    let stopped = false;
    const next = () => {
      if (!stopped) setAt((n) => Math.min(end, n + 1));
    };
    const wait = holdMs(step.tex, words) / speed;
    const text = [words, sayMaths(step.tex) ?? "", step.slip].filter(Boolean).join(". ");
    if (!aloud || !canSpeak || !text) {
      if (running) timer = window.setTimeout(next, wait);
      return () => window.clearTimeout(timer);
    }
    const synth = window.speechSynthesis;
    const speech = new SpeechSynthesisUtterance(text);
    speech.rate = speed;
    const done = () => {
      window.clearTimeout(timer);
      if (running && !stopped) timer = window.setTimeout(next, 900 / speed);
    };
    speech.onend = done;
    speech.onerror = done;
    // Some browsers never say that a voice has finished.
    if (running) timer = window.setTimeout(next, wait + (text.length * 110) / speed);
    synth.speak(speech);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      synth.cancel();
    };
  }, [step, end, running, speed, aloud, canSpeak]);

  // null: not recording. Otherwise how much is done, from 0 to 1.
  const [saved, setSaved] = useState<number | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const saving = useRef<AbortController | null>(null);
  useEffect(() => () => saving.current?.abort(), []);
  const saveVideo = async () => {
    const job = new AbortController();
    saving.current = job;
    setPlaying(false);
    setSaveFailed(false);
    setSaved(0);
    try {
      const lines = steps.map((s) => ({ ...s, words: spokenCaption(s.caption) }));
      const { blob, name } = await recordVideo(lines, {
        speed,
        signal: job.signal,
        onProgress: (done) => setSaved(Math.floor(done * 100) / 100),
      });
      downloadBlob(blob, name);
    } catch {
      if (!job.signal.aborted) setSaveFailed(true);
    } finally {
      if (saving.current === job) saving.current = null;
      setSaved(null);
    }
  };

  const go = (to: number) => {
    setPlaying(false);
    setAt(Math.max(0, Math.min(end, to)));
  };
  const toggle = () => {
    if (at >= end) setAt(0);
    setPlaying(!running);
  };
  const restart = () => {
    const fresh = freeze(note);
    if (!fresh.length) return onClose();
    setFrozen(fresh);
    setWhich(Math.min(which, fresh.length - 1));
    setAt(0);
    setPlaying(true);
  };

  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const picking = event.target instanceof HTMLSelectElement;
      if (event.key === "Escape") onClose();
      else if (picking || (event.key === " " && tabbedTo(event.target))) return;
      else if (event.key === " ") toggle();
      else if (event.key === "ArrowLeft") go(at - 1);
      else if (event.key === "ArrowRight") go(at + 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    // Buttons press on keyup, which Space must not do a second time.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " " && !tabbedTo(event.target)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [onClose]);

  if (!step) return null;
  return createPortal(
    <div ref={panel} className="vt-play" role="dialog" aria-modal="true" aria-label="Play steps">
      <header className="vt-play__top">
        <p>
          Line {at + 1} of {steps.length}
        </p>
        {frozen.length > 1 ? (
          <select
            aria-label="Which derivation"
            value={which}
            onChange={(e) => {
              setWhich(Number(e.target.value));
              setAt(0);
              setPlaying(true);
            }}
          >
            {frozen.map((d, i) => (
              <option key={i} value={i}>
                Derivation {i + 1}
              </option>
            ))}
          </select>
        ) : null}
        <button type="button" className="vt-play__close" onClick={onClose}>
          Close
        </button>
      </header>
      {changed ? (
        <p className="vt-play__changed" role="status">
          The note changed.{" "}
          <button type="button" onClick={restart}>
            Start again
          </button>
        </p>
      ) : null}
      <ol className="vt-play__lines" tabIndex={-1}>
        {steps.slice(0, at + 1).map((s, i) => (
          <li
            key={`${which}-${i}`}
            ref={i === at ? line : undefined}
            aria-current={i === at ? "step" : undefined}
            dangerouslySetInnerHTML={{ __html: lineHtml(s, i === at ? s.marked : null) }}
          />
        ))}
      </ol>
      <div className="vt-play__words">
        {step.caption.length ? (
          <p className="vt-play__caption">
            <Caption parts={step.caption} />
          </p>
        ) : null}
        {step.slip ? <p className="vt-play__slip">{step.slip}</p> : null}
      </div>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {`Line ${at + 1}. ${spokenCaption(step.caption)} ${sayMaths(step.tex) ?? step.tex}. ${step.slip}`}
      </p>
      <footer className="vt-play__controls">
        <button type="button" onClick={() => go(at - 1)} disabled={at === 0}>
          Back
        </button>
        <button type="button" className="vt-play__main" data-autofocus onClick={toggle}>
          {running ? "Pause" : at >= end ? "Play again" : "Play"}
        </button>
        <button type="button" onClick={() => go(at + 1)} disabled={at >= end}>
          Next
        </button>
        <label>
          Speed
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </label>
        {canSpeak ? (
          <button
            type="button"
            role="switch"
            aria-checked={aloud}
            className="vt-play__aloud"
            onClick={() => setAloud(!aloud)}
          >
            Read aloud
          </button>
        ) : null}
        {saved !== null ? (
          <>
            <progress aria-label="Saving video" value={saved} />
            <button type="button" onClick={() => saving.current?.abort()}>
              Cancel video
            </button>
          </>
        ) : canSaveVideo() ? (
          <button
            type="button"
            title="Takes as long as the video lasts. Keep this tab open."
            onClick={() => void saveVideo()}
          >
            Save as video
          </button>
        ) : null}
        {saveFailed ? <p role="alert">The video could not be saved.</p> : null}
      </footer>
    </div>,
    document.body,
  );
}
