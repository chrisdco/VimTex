"use client";

import { memo, useState, type ReactNode } from "react";
import { parseInline, splitAnswer, type AnswerBlock, type Inline } from "@/lib/chat-answer";
import { parsePracticeReply } from "@/lib/practice-reply";
import { parseNote, renderMathToHtml, renderTexDraft } from "@/lib/render-note";
import { useSharedMacros } from "@/lib/use-shared-macros";

/** Half-written maths, drawn as far as it can be read. */
function draftHtml(tex: string, display: boolean): string | null {
  for (let cut = 0; cut < Math.min(12, tex.length); cut += 1) {
    const html = renderTexDraft(tex.slice(0, tex.length - cut), display);
    if (html) return html;
  }
  return null;
}

function MathSpan({ tex, display, open, live }: {
  tex: string;
  display: boolean;
  open?: boolean;
  live: boolean;
}) {
  // Answers are often on screen before the team's macros have arrived.
  useSharedMacros();
  const className = `vt-chat-math${display ? " vt-chat-math--display" : ""}`;
  // KaTeX writes this markup, with links and raw HTML off.
  const drawn = (html: string) => (
    <span className={className} dangerouslySetInnerHTML={{ __html: html }} />
  );
  if (!open) {
    const { html, error } = renderMathToHtml(tex, display);
    if (!error) return drawn(html);
  }
  const draft = open ? draftHtml(tex, display) : null;
  if (draft) return drawn(draft);
  // Not readable as maths: its source, as quiet code rather than an error.
  return live ? null : <code className="vt-chat-inline-code">{tex.trim()}</code>;
}

/** Bare TeX in prose (`\frac{1}{2}`, `x^2`) is drawn too, as in the note. */
function proseWithBareMath(text: string): ReactNode[] {
  // `%` starts a comment in a note, but "20% of the sample" is prose here.
  return parseNote(text.replace(/%/g, "\\%")).map((seg, i) =>
    seg.type === "math" ? (
      <MathSpan key={i} tex={seg.content} display={false} live={false} />
    ) : (
      seg.content.replace(/\\%/g, "%")
    ),
  );
}

function inlineNodes(pieces: Inline[], live: boolean): ReactNode[] {
  return pieces.map((piece, i) => {
    switch (piece.kind) {
      case "strong":
        return (
          <strong key={i} className="vt-chat-strong">
            {inlineNodes(piece.children, live)}
          </strong>
        );
      case "em":
        return (
          <em key={i} className="vt-chat-em">
            {inlineNodes(piece.children, live)}
          </em>
        );
      case "code":
        return (
          <code key={i} className="vt-chat-inline-code">
            {piece.text}
          </code>
        );
      case "math":
        return (
          <MathSpan
            key={i}
            tex={piece.tex}
            display={piece.display}
            open={piece.open}
            live={live}
          />
        );
      default:
        return <span key={i}>{proseWithBareMath(piece.text)}</span>;
    }
  });
}

/** Plain values as props, so a finished block is skipped as more text arrives. */
const Block = memo(function Block({ kind, text, marker, depth, live }: AnswerBlock & { live: boolean }) {
  if (kind === "rule") return <hr className="vt-answer__rule" />;
  if (kind === "code") {
    return (
      <pre className="vt-chat-code">
        <code>{text}</code>
      </pre>
    );
  }
  if (kind === "math") {
    const tex = text.trim().replace(/^(?:\\\[|\$\$)|(?:\\\]|\$\$)$/g, "");
    return <MathSpan tex={tex} display open={live} live={live} />;
  }
  const body = inlineNodes(parseInline(text, live), live);
  if (kind === "heading") return <div className="vt-answer__heading">{body}</div>;
  if (kind === "item") {
    return (
      <div className="vt-answer__item" style={{ marginLeft: `${(depth ?? 0) * 1.25}em` }}>
        <span className="vt-answer__marker">{marker}</span>
        <div>{body}</div>
      </div>
    );
  }
  return <div>{body}</div>;
});

function Blocks({ text, live }: { text: string; live: boolean }) {
  const blocks = splitAnswer(text, live);
  return (
    <div className="vt-answer">
      {blocks.map((block, i) => (
        <Block key={i} {...block} live={live && i === blocks.length - 1} />
      ))}
    </div>
  );
}

/** Folds someone opened, so they stay open when the finished answer moves in. */
const opened = new Set<string>();

function Fold({ label, id, text, live }: {
  label: string;
  id: string;
  text: string;
  live: boolean;
}) {
  const [startOpen] = useState(() => opened.has(id));
  return (
    <details
      className="vt-practice__fold"
      open={startOpen}
      onToggle={(event) => {
        if (event.currentTarget.open) opened.add(id);
        else opened.delete(id);
      }}
    >
      <summary>{label}</summary>
      <Blocks text={text} live={live} />
    </details>
  );
}

/** What Vimothy wrote. `live` while it is still arriving. */
export function ChatAnswer({ text, live = false }: { text: string; live?: boolean }) {
  const practice = parsePracticeReply(text, live);
  if (!practice) return <Blocks text={text} live={live} />;
  return (
    <div className="vt-practice">
      {practice.intro ? <Blocks text={practice.intro} live={false} /> : null}
      {practice.problems.map((item, i) => {
        const last = live && i === practice.problems.length - 1;
        const id = `${item.number}\n${item.problem}\n`;
        return (
          <section key={i} className="vt-practice__problem">
            <p className="vt-practice__label">Problem {item.number}</p>
            <Blocks text={item.problem} live={last && !item.hint && !item.answer} />
            {item.hint ? (
              <Fold label="Hint" id={`${id}hint`} text={item.hint} live={last && !item.answer} />
            ) : null}
            {item.answer ? (
              <Fold label="Answer" id={`${id}answer`} text={item.answer} live={last} />
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
