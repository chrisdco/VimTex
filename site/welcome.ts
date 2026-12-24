import {
  type Range,
  EditorState,
  StateEffect,
  StateField,
  Compartment,
  Transaction,
  Prec,
} from "@codemirror/state";
import {
  EditorView,
  Decoration,
  WidgetType,
  lineNumbers,
  drawSelection,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  type DecorationSet,
} from "@codemirror/view";
import { history, defaultKeymap, historyKeymap } from "@codemirror/commands";
import { vim, getCM } from "@replit/codemirror-vim";
import { renderNoteToHtml } from "@/lib/render-note";
import { latexCompletionExtension } from "@/lib/cm-latex-completion";

const DOC = String.raw`# Two people, one page of maths.

VimTex is a shared scratchpad for equations. You type TeX on one side and read it on the other. Everyone with the link edits the same note.

This page is a note too. Change any of it, headline included.

## Solve one together

\[ ax^2 + bx + c = 0 \]

%demo

## Send the link

Open a room, press Share and copy a link. There are two kinds:

\[ \text{link} = \begin{cases} \text{edit} & \text{they type and chat} \\ \text{view only} & \text{they read along} \end{cases} \]

The server refuses edits from a view-only link, not just the page.

You see each other's cursors, with names. There is a chat beside the note. Click a name to follow that person, or ask everyone to follow you while you explain.

On the public beta a room holds \( 2^5 \) people editing and as many reading. You can also put a note on your own page, and it stays live there.

Until you copy a share link, anyone who has the plain room address can edit. Add a password if the room matters.

## Vim keys, if you want them

Normal, insert and visual mode, with operators and text objects. Try ci{ inside a fraction. Type a backslash and fra, then press Tab, to get \frac{a}{b}.

Never used Vim? Switch to standard keys and it behaves like any text box.

## No dollar signs

Write \sqrt{x^2 + y^2}, with nothing around it, and it is set as maths. Put a line between brackets to give it room:

\[ \sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6} \]

## Check your steps

Turn on Check steps and VimTex tries numbers in each line, to see if it follows from the one before. It would mark this one:

\[ (x+1)^2 = x^2 + 1 \]

It catches slips. It proves nothing.

## Take it with you

Export .tex that opens in Overleaf, Markdown for Obsidian or GitHub, or a PDF. Copy one equation as TeX, SVG or PNG. Older versions are kept with the room, so you can go back.

## What happens to your note

No account is needed. You are a guest, and so is everyone else.

On the public beta the note is stored on the server, then deleted with its history:

\[ t_{\text{deleted}} = t_{\text{opened}} + 30\ \text{days} \]

You can renew it, or choose an hour, a day or a week instead.

Your access to a room is remembered in this browser. Clear the site data and that access goes with it, so keep the edit link.

Notes are not end-to-end encrypted. Do not write secrets in them. If you ask the assistant, @vimothy, your note is sent to the AI service behind the model you pick.

## What it is not

\[ \text{VimTex} \neq \text{Overleaf} \]

There are no projects, packages or bibliography, and KaTeX draws the maths, not a full LaTeX. Work it out here, publish it there.

\[ \text{VimTex} \neq \text{VimTeX} \]

The Vim plugin with nearly the same name is lervag/vimtex, called VimTeX. It is by Karl Yngve Lervåg, and it is what you want inside Vim or Neovim.

## Who made it

Bosco Chanam made the original VimTex: the editor, the shared editing and the AI chat. This version is a fork that builds on his work.
`;
const START = DOC.replace("%demo\n\n", "");
const LAST = String.raw`\[ x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a} \]`;
const DONE = DOC.replace(
  "%demo",
  [
    String.raw`\[ x^2 + \frac{b}{a}x = -\frac{c}{a} \]`,
    String.raw`\[ \left(x + \frac{b}{2a}\right)^2 = \frac{b^2}{4a^2} - \frac{c}{a} \]`,
    String.raw`\[ x + \frac{b}{2a} = \pm\frac{\sqrt{b^2 - 4ac}}{2a} \]`,
    LAST,
  ].join("\n\n"),
);
const $ = (id: string) => document.getElementById(id)!;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- peers ---------- */
type P = { name: string; color: string; pos: number };
const move = StateEffect.define<{ i: number; pos: number }>();
class Flag extends WidgetType {
  constructor(
    readonly p: P,
    readonly low: boolean,
  ) {
    super();
  }
  eq(o: Flag) {
    return o.p.name === this.p.name && o.low === this.low;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "peer" + (this.low ? " low" : "");
    s.style.setProperty("--c", this.p.color);
    s.setAttribute("aria-hidden", "true");
    const b = document.createElement("b");
    b.textContent = this.p.name;
    s.append(b);
    return s;
  }
  ignoreEvent() {
    return true;
  }
}
const peers = StateField.define<P[]>({
  create: () => [
    { name: "Noor", color: "var(--p1)", pos: -1 },
    { name: "Tomas", color: "var(--p2)", pos: -1 },
  ],
  update(v, tr) {
    if (tr.docChanged)
      v = v.map((p) => (p.pos < 0 ? p : { ...p, pos: tr.changes.mapPos(p.pos, 1) }));
    for (const e of tr.effects)
      if (e.is(move)) v = v.map((p, i) => (i === e.value.i ? { ...p, pos: e.value.pos } : p));
    return v;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (v) =>
      Decoration.set(
        v
          .filter((p) => p.pos >= 0)
          .map((p) =>
            Decoration.widget({ widget: new Flag(p, p.name === "Tomas"), side: 1 }).range(p.pos),
          ),
        true,
      ),
    ),
});
/* ---------- colours for the source ---------- */
const paint = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(v: EditorView) {
      this.decorations = this.make(v);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.make(u.view);
    }
    make(v: EditorView) {
      const r: Range<Decoration>[] = [];
      for (const { from, to } of v.visibleRanges)
        for (let p = from; p <= to; ) {
          const l = v.state.doc.lineAt(p);
          if (/^#+ /.test(l.text)) r.push(Decoration.mark({ class: "hd" }).range(l.from, l.to));
          else
            for (const m of l.text.matchAll(/\\(?:[a-zA-Z]+|[^a-zA-Z])|[{}^_]/g))
              r.push(
                Decoration.mark({ class: m[0].length > 1 ? "cmd" : "br" }).range(
                  l.from + m.index!,
                  l.from + m.index! + m[0].length,
                ),
              );
          p = l.to + 1;
        }
      return Decoration.set(r, true);
    }
  },
  { decorations: (x) => x.decorations },
);
const setHere = StateEffect.define<[number, number]>();
const here = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setHere)) {
        const d: Range<Decoration>[] = [];
        for (let n = e.value[0]; n <= Math.min(e.value[1], tr.state.doc.lines); n++)
          d.push(Decoration.line({ class: "here" }).range(tr.state.doc.line(n).from));
        v = Decoration.set(d);
      }
    return v;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/* ---------- editor ---------- */
const keys = new Compartment();
let vimOn = !matchMedia("(pointer: coarse)").matches,
  mine = false;
const remote = Transaction.userEvent.of("peer");
const attrs = EditorView.contentAttributes.of({
  "aria-label": "Source of this page",
  spellcheck: "false",
  autocapitalize: "off",
  autocorrect: "off",
});
const view = new EditorView({
  parent: $("ed"),
  state: EditorState.create({
    doc: calm ? DONE : START,
    extensions: [
      keys.of(vimOn ? vim() : []),
      lineNumbers(),
      history(),
      EditorState.allowMultipleSelections.of(true),
      EditorView.clickAddsSelectionRange.of(() => false),
      drawSelection(),
      EditorView.lineWrapping,
      peers,
      paint,
      here,
      latexCompletionExtension,
      attrs,
      Prec.low(keymap.of([...defaultKeymap, ...historyKeymap])),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          render();
          if (!u.transactions.some((t) => t.isUserEvent("peer"))) takeOver();
        }
        if (u.selectionSet && view.hasFocus)
          mark(blockAt(u.state.doc.lineAt(u.state.selection.main.head).number), false);
      }),
    ],
  }),
});
function hookMode() {
  const cm = getCM(view);
  cm?.on("vim-mode-change", (e: { mode: string }) => {
    $("mode").textContent = e.mode[0].toUpperCase() + e.mode.slice(1);
  });
  $("mode").textContent = vimOn ? "Normal" : "Standard";
}
hookMode();
$("keys").textContent = vimOn ? "Turn Vim keys off" : "Turn Vim keys on";
const HOW = vimOn ? "Press i to type here yourself." : "Tap the text to type.";

/* ---------- rendered side ---------- */
type B = { a: number; b: number; el: HTMLElement; src: string };
let blocks: B[] = [];
const out = $("out");
const act = document.createElement("div");
act.className = "act";
act.innerHTML =
  '<a class="go" href="/" data-room>Open a room</a><span>No account, nothing to install</span>';
function chunks(t: string) {
  const r: { a: number; b: number; src: string }[] = [];
  let cur: string[] = [],
    a = 1;
  t.split("\n")
    .concat("")
    .forEach((l, i) => {
      if (l.trim()) {
        if (!cur.length) a = i + 1;
        cur.push(l);
      } else if (cur.length) {
        r.push({ a, b: i, src: cur.join("\n") });
        cur = [];
      }
    });
  return r;
}
function render() {
  const old = blocks;
  let k = 0;
  blocks = chunks(view.state.doc.toString()).map((c, i) => {
    let el = old[i]?.el;
    if (!el) {
      el = document.createElement("div");
      el.className = "blk";
    }
    if (!old[i] || old[i].src !== c.src) el.innerHTML = renderNoteToHtml(c.src);
    k = i;
    return { ...c, el };
  });
  for (let i = k + 1; i < old.length; i++) old[i].el.remove();
  blocks.forEach((b, i) => {
    const at = i > 1 ? i + 1 : i;
    if (out.children[at] !== b.el && !(act.parentNode !== out && out.children[i] === b.el))
      out.insertBefore(b.el, out.children[at] || null);
  });
  const third = blocks[1]?.el;
  if (third && act.previousSibling !== third) third.after(act);
}
render();
const blockAt = (line: number) => blocks.findIndex((b) => line >= b.a && line <= b.b);
let cur = -1;
function mark(i: number, scroll = true) {
  if (i < 0) return;
  const b = blocks[i];
  blocks.forEach((x, j) => x.el.classList.toggle("here", j === i && scroll === false));
  if (scroll && i === cur) return;
  cur = i;
  const fx: StateEffect<unknown>[] = [setHere.of([b.a, b.b])];
  if (scroll)
    fx.push(EditorView.scrollIntoView(view.state.doc.line(b.a).from, { y: "start", yMargin: 48 }));
  queueMicrotask(() => view.dispatch({ effects: fx }));
}
out.addEventListener("click", (e) => {
  if ((e.target as Element).closest("a,button") || !getSelection()!.isCollapsed) return;
  const el = (e.target as Element).closest(".blk");
  const i = blocks.findIndex((b) => b.el === el);
  if (i < 0) return;
  view.dispatch({
    selection: { anchor: view.state.doc.line(blocks[i].a).from },
    effects: EditorView.scrollIntoView(view.state.doc.line(blocks[i].a).from, {
      y: "nearest",
      yMargin: 60,
    }),
  });
  view.focus();
  mark(i, false);
});
/* the source follows the page as you read */
let tick = false;
addEventListener(
  "scroll",
  () => {
    if (tick) return;
    tick = true;
    requestAnimationFrame(() => {
      tick = false;
      if (view.hasFocus && !calm && mine) return;
      const y = innerWidth < 800 ? 340 : innerHeight * 0.22;
      if (scrollY < 40 && innerWidth < 800) return;
      if (scrollY < 40) {
        cur = -1;
        view.dispatch({ effects: [setHere.of([1, 0]), EditorView.scrollIntoView(0)] });
        return;
      }
      const i = blocks.findIndex((b) => b.el.getBoundingClientRect().bottom > y);
      mark(i < 0 ? blocks.length - 1 : i);
    });
  },
  { passive: true },
);

/* ---------- the script ---------- */
let run = 0,
  paused = false;
const say = (t: string) => {
  $("say").textContent = t;
};
const sleep = async (ms: number, id: number) => {
  for (let t = 0; t < ms || paused; t += 40) {
    if (id !== run) throw 0;
    await new Promise((r) => setTimeout(r, 40));
  }
  if (id !== run) throw 0;
};
const follow = () => {
  if (innerWidth < 800 && scrollY < 700 && !view.hasFocus) {
    const p = view.state.field(peers).reduce((m, x) => Math.max(m, x.pos), 0);
    view.dispatch({ effects: EditorView.scrollIntoView(p, { y: "center" }) });
  }
};
const pos = (i: number) => view.state.field(peers)[i].pos;
const go = (i: number, p: number) =>
  view.dispatch({ effects: move.of({ i, pos: p }), annotations: [remote] });
function put(i: number, s: string, step = s.length) {
  const p = pos(i);
  view.dispatch({
    changes: { from: p, insert: s },
    annotations: [remote, Transaction.addToHistory.of(false)],
  });
  go(i, p + step);
}
async function write(i: number, s: string, id: number) {
  put(i, "\n\n\\[  \\]", 5);
  follow();
  await sleep(300, id);
  for (const m of s.matchAll(/\\left\(|\\right\)|\\[a-zA-Z]+|./g)) {
    const t = m[0];
    if (t === "\\left(") put(i, "\\left(\\right)", 6);
    else if (t === "\\right)") go(i, pos(i) + 7);
    else if (t === "\\frac") put(i, "\\frac{}{}", 5);
    else if (t === "\\sqrt") put(i, "\\sqrt{}", 5);
    else if (t === "{" || t === "}") go(i, pos(i) + 1);
    else put(i, t);
    await sleep(t.length > 2 ? 210 : t === " " ? 30 : 62 + Math.random() * 60, id);
  }
}
const find = (s: string) => view.state.doc.toString().indexOf(s);
async function demo() {
  const id = ++run;
  paused = false;
  $("play").textContent = "Pause demo";
  try {
    const first = "bx + c = 0 \\]";
    go(0, find(first) + first.length);
    go(1, find("## Solve") + 9);
    follow();
    await sleep(1300, id);
    await write(0, String.raw`x^2 + \frac{b}{a}x = -\frac{c}{a}`, id);
    go(1, pos(0) + 3);
    await sleep(500, id);
    go(0, find("ax^2") + 2);
    await write(
      1,
      String.raw`\left(x + \frac{b}{2a}\right)^2 = \frac{b^2}{2a^2} - \frac{c}{a}`,
      id,
    );
    await sleep(700, id);
    go(0, find("{b^2}{2a^2}") + 7);
    say("Scripted demo: Noor fixes a slip in the line Tomas wrote.");
    await sleep(1100, id);
    const p = pos(0);
    view.dispatch({
      changes: { from: p - 1, to: p, insert: "4" },
      annotations: [remote, Transaction.addToHistory.of(false)],
    });
    await sleep(1300, id);
    say("Scripted demo, not real people. " + HOW);
    go(0, find("- \\frac{c}{a} \\]") + 0);
    const l2 = view.state.doc.lineAt(find("{4a^2}"));
    go(0, l2.to);
    go(1, l2.from + 10);
    await write(0, String.raw`x + \frac{b}{2a} = \pm\frac{\sqrt{b^2 - 4ac}}{2a}`, id);
    const l3 = view.state.doc.lineAt(pos(0));
    go(1, l3.to);
    await sleep(500, id);
    go(0, l3.from + 8);
    await write(1, String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`, id);
    await sleep(600, id);
    say("Demo finished. " + HOW);
    $("play").textContent = "Play again";
    run++;
  } catch {
    /* stopped */
  }
}
function load(t: string) {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: t },
    effects: [move.of({ i: 0, pos: -1 }), move.of({ i: 1, pos: -1 })],
    annotations: [remote, Transaction.addToHistory.of(false)],
  });
  mine = false;
}
function takeOver() {
  if (mine) return;
  mine = true;
  run++;
  queueMicrotask(() =>
    view.dispatch({ effects: [move.of({ i: 0, pos: -1 }), move.of({ i: 1, pos: -1 })] }),
  );
  say("Demo stopped. This copy is yours. It stays in this tab and is not shared.");
  $("play").textContent = "Play again";
}
$("play").onclick = () => {
  if ($("play").textContent === "Pause demo") {
    paused = true;
    $("play").textContent = "Resume demo";
  } else if (paused) {
    paused = false;
    $("play").textContent = "Pause demo";
  } else {
    run++;
    load(START);
    say("Scripted demo, not real people. " + HOW);
    demo();
  }
};
$("reset").onclick = () => {
  run++;
  paused = false;
  load(DONE);
  scrollTo(0, 0);
  say("Back to the original page.");
  $("play").textContent = "Play demo";
};
$("keys").onclick = () => {
  vimOn = !vimOn;
  view.dispatch({ effects: keys.reconfigure(vimOn ? vim() : []) });
  hookMode();
  $("keys").textContent = vimOn ? "Turn Vim keys off" : "Turn Vim keys on";
  say(
    vimOn
      ? "Vim keys on. Press i to type, Escape to stop."
      : "Standard keys. Click in the text and type.",
  );
  view.focus();
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(view.state.doc.toString());
    $("copy").textContent = "Source copied";
  } catch {
    $("copy").textContent = "Could not copy. Select the source instead";
  }
};
document.querySelectorAll<HTMLElement>("[data-go]").forEach(
  (a) =>
    (a.onclick = (e) => {
      e.preventDefault();
      const h = [...out.querySelectorAll("h2")].find((x) => x.textContent === a.dataset.go);
      h?.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
    }),
);
if (calm) {
  say("Demo not playing, because you asked for less motion. " + HOW);
  $("play").textContent = "Play demo";
  run++;
} else {
  say("Scripted demo, not real people. " + HOW);
  demo();
}
