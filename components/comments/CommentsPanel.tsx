"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import "./comments.css";
import { CloseIcon, CopyIcon } from "@/components/chat/icons";
import { CommentForm } from "@/components/comments/CommentForm";
import { CommentText } from "@/components/comments/CommentText";
import { goToRange } from "@/components/comments/go-to-comment";
import { useComments } from "@/components/comments/use-comments";
import { SidePanelHeader } from "@/components/SidePanelHeader";
import { commentEditor } from "@/lib/comments/editor";
import type { CommentMessage } from "@/lib/comments/entries";
import { commentsAsText, type CommentStore, type CommentThread } from "@/lib/comments/store";
import { formatRelativeTime } from "@/lib/room-chat";
import { notify } from "@/lib/toasts";
import type { PeerInfo } from "@/lib/types";

type Shared = {
  store: CommentStore;
  userName: string;
  /** Present people, for the @ list. */
  present: readonly string[];
  /** Everyone whose name can stand out in a comment, one per line. */
  known: string;
  /** A thread left the list: say so, and keep keyboard focus in the panel. */
  onGone: (said: string) => void;
};

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

export function CommentsPanel({
  userName,
  peers,
  selfClientId,
  onClose,
}: {
  userName: string;
  peers: readonly PeerInfo[];
  selfClientId: number | null;
  onClose: () => void;
}) {
  const { store, threads, draft, activeId } = useComments();
  const [wantResolved, setWantResolved] = useState(false);
  const [news, setNews] = useNews(threads, store?.me ?? "");
  const body = useRef<HTMLDivElement>(null);

  const present = useMemo(
    () => [
      ...new Set(peers.filter((p) => p.clientId !== selfClientId).map((p) => p.name)),
    ],
    [peers, selfClientId],
  );
  const known = useMemo(() => {
    const authors = threads.flatMap((t) => t.messages.map((m) => m.name));
    return [...new Set([userName, ...present, ...authors])].join("\n");
  }, [threads, present, userName]);

  if (!store) return null;
  const { readOnly } = store;
  const open = threads.filter((t) => !t.resolved);
  const resolved = threads.filter((t) => t.resolved);
  const active = threads.find((t) => t.id === activeId);
  // Going to an open comment from the editor switches to the list that holds it.
  const showResolved =
    wantResolved && resolved.length > 0 && !(active && !active.resolved);
  // The one in use stays put when someone else resolves it, with any reply
  // being typed.
  const shown = threads.filter(
    (t) => Boolean(t.resolved) === showResolved || t.id === activeId,
  );
  const shared: Shared = {
    store,
    userName,
    present,
    known,
    onGone: (said) => {
      store.setActive(null);
      setNews(said);
      body.current?.focus();
    },
  };

  const show = (resolvedOnes: boolean) => {
    store.setActive(null);
    setWantResolved(resolvedOnes);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(commentsAsText(threads));
      notify.success(`Copied ${plural(open.length, "open comment")}`);
    } catch {
      notify.error("Could not copy to the clipboard");
    }
  };

  return (
    <div className="vt-comments">
      <SidePanelHeader
        title="Comments"
        meta={threads.length > 0 ? `${open.length} open` : null}
        actions={
          <>
            {open.length > 0 ? (
              <button
                type="button"
                className="vt-panel-header__icon-btn"
                aria-label="Copy open comments as text"
                title="Copy open comments as text"
                onClick={() => void copy()}
              >
                <CopyIcon />
              </button>
            ) : null}
            <button
              type="button"
              className="vt-panel-header__icon-btn"
              aria-label="Close comments"
              onClick={onClose}
            >
              <CloseIcon />
            </button>
          </>
        }
      />
      <p className="sr-only" role="status">
        {news}
      </p>
      <div ref={body} tabIndex={-1} className="vt-comments__body">
        {readOnly ? (
          <p className="vt-comments__note">
            You have a view-only link. You can read these comments. Writing one
            needs an edit link.
          </p>
        ) : null}

        {draft && !readOnly ? (
          <section className="vt-comment vt-comment--active" aria-label="New comment">
            <Quote text={draft.anchor.quote} />
            <CommentForm
              // A new selection is a new form, with the words kept.
              key={`${draft.anchor.first}-${draft.anchor.last}`}
              label="Your comment"
              submitLabel="Comment"
              value={draft.text}
              names={present}
              onChange={(text) => store.setDraftText(text)}
              onSubmit={() => {
                const problem = store.saveDraft(userName);
                if (!problem) commentEditor()?.focus();
                return problem;
              }}
              onCancel={() => {
                store.dropDraft();
                commentEditor()?.focus();
              }}
            />
          </section>
        ) : null}

        {resolved.length > 0 ? (
          <div className="vt-comments__filter" role="group" aria-label="Which comments">
            <button type="button" aria-pressed={!showResolved} onClick={() => show(false)}>
              Open ({open.length})
            </button>
            <button type="button" aria-pressed={showResolved} onClick={() => show(true)}>
              Resolved ({resolved.length})
            </button>
          </div>
        ) : null}

        {shown.length > 0 ? (
          <ol className="vt-comments__list" aria-label={showResolved ? "Resolved" : "Open"}>
            {shown.map((thread) => (
              <Thread
                key={thread.id}
                thread={thread}
                active={thread.id === activeId}
                {...shared}
              />
            ))}
          </ol>
        ) : draft ? null : (
          <p className="vt-comments__note">
            {threads.length > 0
              ? "Every comment is resolved."
              : readOnly
                ? "There are no comments in this note."
                : "No comments yet. Select some text and choose Comment, or press gc in Vim."}
          </p>
        )}

        {threads.length > 0 ? (
          <p className="vt-comments__foot">
            Names are typed by each person and not checked. Comments belong to
            the room: everyone with its link can read them.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** What others wrote while the panel is open, in words for a screen reader. */
function useNews(threads: readonly CommentThread[], me: string) {
  const known = useRef<Set<string> | null>(null);
  const [news, setNews] = useState("");
  useEffect(() => {
    const before = known.current;
    known.current = new Set(threads.flatMap((t) => t.messages.map((m) => m.id)));
    if (!before) return;
    const fresh = threads.flatMap((t) =>
      t.messages
        .filter((m) => !before.has(m.id) && m.by !== me)
        .map((m) => ({ m, reply: m.id !== t.messages[0]!.id })),
    );
    if (fresh.length === 0) return;
    const { m, reply } = fresh.at(-1)!;
    setNews(
      fresh.length > 1
        ? `${fresh.length} new messages in comments`
        : `${m.name} ${reply ? "replied" : "commented"}: ${m.text.slice(0, 200)}`,
    );
  }, [threads, me]);
  return [news, setNews] as const;
}

function Quote({ text }: { text: string }) {
  return <blockquote className="vt-comment__quote">{text}</blockquote>;
}

function Thread({
  thread,
  active,
  ...shared
}: { thread: CommentThread; active: boolean } & Shared) {
  const { store, userName, present, onGone } = shared;
  const [reply, setReply] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const card = useRef<HTMLLIElement>(null);
  const replyButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Not while it is being pressed: the button would move from under the finger.
    if (!active || card.current?.contains(document.activeElement)) return;
    card.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const { range, line, resolved } = thread;
  const place = line ? `Line ${line}` : "Text removed";
  const closeReply = () => {
    setReply(null);
    requestAnimationFrame(() => replyButton.current?.focus());
  };

  return (
    <li
      ref={card}
      className={active ? "vt-comment vt-comment--active" : "vt-comment"}
      aria-current={active ? "true" : undefined}
      aria-label={`${place}, ${thread.messages[0]!.name}, ${plural(thread.messages.length, "message")}`}
      onFocus={() => store.setActive(thread.id)}
      onClick={() => store.setActive(thread.id)}
    >
      <Quote text={thread.quote} />
      {range ? (
        <button
          type="button"
          className="vt-comment-link"
          onClick={() => goToRange(range)}
        >
          Go to line {line}
        </button>
      ) : (
        <p className="vt-comment__gone">
          This text is no longer in the note. If it comes back, the comment
          returns to it.
        </p>
      )}

      {thread.messages.map((message) => (
        <Message key={message.id} thread={thread} message={message} {...shared} />
      ))}
      {resolved ? (
        <p className="vt-comment__meta">
          Resolved by {resolved.name}, <Time at={resolved.at} />
        </p>
      ) : null}

      {store.readOnly ? null : reply !== null ? (
        <CommentForm
          label="Your reply"
          submitLabel="Reply"
          value={reply}
          names={present}
          onChange={setReply}
          onSubmit={() => {
            const problem = store.reply(thread.id, userName, reply);
            if (!problem) closeReply();
            return problem;
          }}
          onCancel={closeReply}
        />
      ) : confirming ? (
        <Confirm
          question={`Delete this comment and its ${plural(thread.messages.length, "message")} for everyone?`}
          onYes={() => {
            store.deleteThread(thread.id);
            onGone("Comment deleted");
          }}
          onNo={() => setConfirming(false)}
        />
      ) : (
        <div className="vt-comment__actions">
          <button
            ref={replyButton}
            type="button"
            className="vt-comment-link"
            onClick={() => setReply("")}
          >
            Reply
          </button>
          <button
            type="button"
            className="vt-comment-link"
            onClick={(event) => {
              // Its card moves to the other list; do not follow it there.
              event.stopPropagation();
              store.setResolved(thread.id, !resolved, userName);
              onGone(resolved ? "Comment reopened" : "Comment resolved");
            }}
          >
            {resolved ? "Reopen" : "Resolve"}
          </button>
          {resolved ? (
            <button type="button" className="vt-comment-link" onClick={() => setConfirming(true)}>
              Delete all of it
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}

function Message({
  thread,
  message,
  store,
  present,
  known,
  onGone,
}: { thread: CommentThread; message: CommentMessage } & Shared) {
  const [edit, setEdit] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const mine = message.by === store.me && !store.readOnly;

  if (edit !== null) {
    return (
      <CommentForm
        label="Edit your message"
        submitLabel="Save"
        value={edit}
        names={present}
        onChange={setEdit}
        onSubmit={() => {
          const problem = store.edit(thread.id, message, edit);
          if (!problem) setEdit(null);
          return problem;
        }}
        onCancel={() => setEdit(null)}
      />
    );
  }
  return (
    <div className="vt-comment__message">
      <p className="vt-comment__meta">
        <span className="vt-comment__name">{message.name}</span>
        {message.by === store.me ? " (you)" : ""}
        {", "}
        <Time at={message.at} />
        {message.editedAt ? ", edited" : ""}
        {mine && !confirming ? (
          <span className="vt-comment__own">
            <button type="button" className="vt-comment-link" onClick={() => setEdit(message.text)}>
              Edit
            </button>
            <button type="button" className="vt-comment-link" onClick={() => setConfirming(true)}>
              Delete
            </button>
          </span>
        ) : null}
      </p>
      <CommentText text={message.text} names={known} />
      {confirming ? (
        <Confirm
          question="Delete your message for everyone?"
          onYes={() => {
            store.deleteMessage(thread.id, message);
            onGone("Message deleted");
          }}
          onNo={() => setConfirming(false)}
        />
      ) : null}
    </div>
  );
}

function Confirm({
  question,
  onYes,
  onNo,
}: {
  question: string;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div className="vt-comment__confirm" role="group" aria-label={question}>
      <p>{question}</p>
      <button type="button" className="vt-btn vt-btn--ghost" autoFocus onClick={(event) => {
          event.stopPropagation();
          onYes();
        }}
      >
        Delete
      </button>
      <button type="button" className="vt-btn vt-btn--ghost" onClick={onNo}>
        Keep
      </button>
    </div>
  );
}

function Time({ at }: { at: number }) {
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()}>
      {formatRelativeTime(at)}
    </time>
  );
}
