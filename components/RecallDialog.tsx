"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import "./recall.css";
import {
  askAgain,
  buildQuestions,
  findSource,
  loadMissed,
  pickRound,
  questionHtml,
  saveMissed,
  type RecallQuestion,
} from "@/lib/recall";
import { useDialogFocus } from "@/lib/use-dialog-focus";

type Props = {
  open: boolean;
  note: string;
  onClose: () => void;
  onGoTo: (find: (note: string) => number) => void;
};

/** Escaped note text and drawn maths, as in the preview. */
function Maths({ source, inline }: { source: string; inline?: boolean }) {
  const html = useMemo(() => questionHtml(source), [source]);
  const Tag = inline ? "span" : "div";
  return <Tag className="vt-recall__maths" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function RecallDialog(props: Props) {
  return props.open ? <Recall {...props} /> : null;
}

function Recall({ note, onClose, onGoTo }: Props) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useDialogFocus(true, panelRef);

  const questions = useMemo(() => buildQuestions(note), [note]);
  const [round, setRound] = useState(() => pickRound(questions, loadMissed()));
  const [queue, setQueue] = useState(round);
  const [asked, setAsked] = useState(() => new Set(round.map((q) => q.id)));
  const [missed, setMissed] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState(false);
  /** Goes up with each question, so the same one coming back is new again. */
  const [turn, setTurn] = useState(0);
  const question = queue[0];
  const finished = !question && round.length > 0;

  const rate = (knew: boolean) => {
    if (!question || !shown) return;
    if (!knew) setMissed(new Set(missed).add(question.id));
    // Missed once in this round still counts as missed next time.
    saveMissed(question.id, !knew || missed.has(question.id));
    setQueue(knew ? queue.slice(1) : askAgain(queue));
    setShown(false);
    setTurn(turn + 1);
  };

  const begin = (next: RecallQuestion[], seen: Set<string>) => {
    setRound(next);
    setQueue(next);
    setAsked(seen);
    setMissed(new Set());
    setShown(false);
    setTurn(turn + 1);
  };
  const next = useMemo(
    () => (finished ? pickRound(questions, new Set(), asked) : []),
    [finished, questions, asked],
  );

  // Focus follows what is new, so it is read out and Space keeps working.
  useEffect(() => {
    (shown ? answerRef : finished ? endRef : promptRef).current?.focus({
      preventScroll: !shown,
    });
  }, [shown, finished, turn]);

  const act = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    act.current = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const target = event.target as Element | null;
      // Something else on top, such as the command palette, has the keys.
      if (target !== document.body && !panelRef.current?.contains(target)) return;
      if (event.key === "Escape") onClose();
      else if (event.repeat) return;
      else if (event.key === " " && question && !shown && !target?.closest("button")) setShown(true);
      else if (event.key === "1" && shown) rate(true);
      else if (event.key === "2" && shown) rate(false);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => act.current(event);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const look = round.filter((q) => missed.has(q.id));

  return (
    <div
      ref={panelRef}
      className="vt-overlay vt-recall fixed inset-0 z-50 flex items-end justify-center bg-canvas/80 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="vt-dialog vt-elevated vt-recall__panel">
        <header className="vt-recall__top">
          <h2 id={titleId}>Test yourself</h2>
          {question ? <span className="vt-recall__left">{queue.length} to go</span> : null}
          <button type="button" className="vt-recall__close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {question ? (
          <>
            <div className="vt-recall__body" key={turn}>
              <div ref={promptRef} tabIndex={-1} data-autofocus role="group" aria-label="Question">
                {question.section ? <p className="vt-recall__section">{question.section}</p> : null}
                <p className="vt-recall__ask">{question.ask}</p>
                <div className="vt-recall__prompt">
                  <Maths source={question.prompt} />
                </div>
              </div>
              {shown ? (
                <div ref={answerRef} tabIndex={-1} role="group" aria-label="Answer" className="vt-recall__answer">
                  <Maths source={question.answer} />
                </div>
              ) : null}
            </div>
            <footer className="vt-recall__actions">
              {shown ? (
                <>
                  <button type="button" className="vt-btn" aria-keyshortcuts="1" onClick={() => rate(true)}>
                    Knew it <kbd aria-hidden>1</kbd>
                  </button>
                  <button type="button" className="vt-btn" aria-keyshortcuts="2" onClick={() => rate(false)}>
                    Again <kbd aria-hidden>2</kbd>
                  </button>
                </>
              ) : (
                <button type="button" className="vt-btn" aria-keyshortcuts="Space" onClick={() => setShown(true)}>
                  Show answer <kbd aria-hidden>Space</kbd>
                </button>
              )}
            </footer>
          </>
        ) : finished ? (
          <>
            <div className="vt-recall__body">
              <div ref={endRef} tabIndex={-1} data-autofocus role="group" aria-label="Results">
                <p className="vt-recall__score">
                  You knew {round.length - look.length} of {round.length}.
                </p>
                <p className="vt-recall__hint">
                  {look.length
                    ? "Look at these again. They come first next time."
                    : "Nothing to go back to."}
                </p>
              </div>
              {look.length ? (
                <ul className="vt-recall__list">
                  {look.map((q) => (
                    <li key={q.id}>
                      <button type="button" onClick={() => onGoTo((now) => findSource(now, q))}>
                        <Maths inline source={q.kind === "next-line" ? q.answer : q.prompt} />
                        <span className="vt-recall__go">Go to it</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <footer className="vt-recall__actions">
              <button type="button" className="vt-btn" onClick={onClose}>
                Done
              </button>
              {next.length ? (
                <button
                  type="button"
                  className="vt-btn"
                  onClick={() => begin(next, new Set([...asked, ...next.map((q) => q.id)]))}
                >
                  Next {next.length}
                </button>
              ) : (
                <button
                  type="button"
                  className="vt-btn"
                  onClick={() => {
                    const again = pickRound(questions, loadMissed());
                    begin(again, new Set(again.map((q) => q.id)));
                  }}
                >
                  Go again
                </button>
              )}
            </footer>
          </>
        ) : (
          <>
            <div className="vt-recall__body">
              <p className="vt-recall__hint" ref={endRef} tabIndex={-1} data-autofocus>
                No questions here yet. Write something like &ldquo;Definition (Group). A set
                with&hellip;&rdquo;, or a sentence that ends in a colon with an equation under it.
              </p>
            </div>
            <footer className="vt-recall__actions">
              <button type="button" className="vt-btn" onClick={onClose}>
                Done
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
