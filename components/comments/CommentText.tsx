"use client";

import { memo, useMemo, type ReactNode } from "react";
import { normalizeChatMathDelimiters } from "@/lib/chat-math";
import { parseNote, renderMathToHtml } from "@/lib/render-note";
import { useSharedMacros } from "@/lib/use-shared-macros";

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `@Ada` stands out when it names someone here. It is only text: no notice is sent. */
function withMentions(text: string, names: readonly string[], key: string): ReactNode {
  if (names.length === 0 || !text.includes("@")) return text;
  const known = names.map(escapeRegExp).join("|");
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(@(?:${known}))(?![\\p{L}\\p{N}])`, "giu");
  return text
    .split(pattern)
    .map((part, i) =>
      i % 2 ? (
        <strong key={`${key}-${i}`} className="vt-comment__mention">
          {part}
        </strong>
      ) : (
        part
      ),
    );
}

/**
 * A comment as written, with its maths. Words are React text and maths is
 * KaTeX without trusted commands, so nothing in a comment can become HTML.
 */
export const CommentText = memo(function CommentText({
  text,
  names,
}: {
  text: string;
  /** Joined, so that memo can compare them. */
  names: string;
}) {
  const macros = useSharedMacros();
  return useMemo(() => {
    const known = names
      .split("\n")
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    // In a note % starts a remark; here it is only a percent sign.
    const source = normalizeChatMathDelimiters(text.replace(/(?<!\\)%/g, "\\%"));
    return (
      <div className="vt-comment__text">
        {parseNote(source).map((seg, i) =>
          seg.type === "text" ? (
            <span key={i}>
              {withMentions(seg.content.replace(/\\%/g, "%"), known, String(i))}
            </span>
          ) : (
            <span
              key={i}
              className={seg.display ? "vt-comment__display" : undefined}
              dangerouslySetInnerHTML={{
                __html: renderMathToHtml(seg.content, seg.display).html,
              }}
            />
          ),
        )}
      </div>
    );
    // Drawn again when the team's macros arrive or change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, names, macros]);
});
