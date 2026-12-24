import * as K from "./keys.mjs";
const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const caps = (s) =>
  s
    .split(" ")
    .map((k) => `<kbd>${esc(k)}</kbd>`)
    .join(" ");
let n = 0;
const SHORT = [
  "",
  "Sharing",
  "Moving",
  "Changing",
  "Inside braces",
  "Finding",
  "Typing maths",
  "Symbols",
  "The room",
  "Your data",
];
const row = (k, what, extra = "") =>
  `<div class="e" id="e${++n}"${extra}><dt>${k}</dt><dd>${what}</dd></div>`;
const vimRows = (rows) =>
  rows
    .map(([k, w, , b, a]) =>
      row(caps(k), w, b || a ? ` data-b="${esc(b)}" data-a="${esc(a)}"` : ""),
    )
    .join("");
const code = (s) => `<code>${esc(s)}</code>`;
export function manual(tex) {
  const sym = (list) =>
    list
      .map(([src, name, show]) =>
        row(
          `<span class="r">${tex("\\displaystyle " + (show || src), false)}</span>`,
          `${code(src)}<span>${name}</span>`,
          ` data-src="${esc(src)}"`,
        ),
      )
      .join("");
  const S = (i, id, title, intro, body, cls = "") =>
    `<section class="ch ${cls}" id="${id}" data-n="${i}" data-short="${SHORT[i]}"><header><span class="no">${i}</span><h2>${title}</h2>${intro ? `<p>${intro}</p>` : ""}</header><dl class="t">${body}</dl></section>`;
  return [
    S(
      1,
      "share",
      "Opening and sharing",
      "A room is a page of maths at its own address. Whoever has the link can join it.",
      row("Open a room", "You land straight in it. There is no account and no project to set up.") +
        row("Share, Copy edit link", "The other person can type in the note and in the chat.") +
        row("Share, Copy view-only link", "They can read along. The server refuses their edits.") +
        row(
          "The plain address",
          "Until you copy a share link, anyone who has the room address can edit.",
        ) +
        row("Room settings", "Set a password, or how long the room lasts.") +
        row("Cursors", "You see where the others are, with their names.") +
        row(
          "Several people",
          "On the public beta, up to 32 people editing one room and 32 reading.",
        ),
      "prose",
    ),
    S(
      2,
      "move",
      "Moving",
      "In Normal mode. Vim keys are on when you start. You can switch to standard keys in Preferences.",
      vimRows(K.MOVE),
    ),
    S(
      3,
      "change",
      "Changing",
      "Put a number in front of most of these to repeat them.",
      vimRows(K.CHANGE),
    ),
    S(
      4,
      "objects",
      "Changing the inside of things",
      "This is where Vim suits LaTeX, which is mostly brackets inside brackets.",
      vimRows(K.OBJECT),
    ),
    S(5, "select", "Selecting, finding, replacing", "", vimRows(K.SELECT)),
    S(
      6,
      "type",
      "Typing maths",
      "While you type. Dollar signs work, and are not needed.",
      row(
        code("\\fra") + " <kbd>Tab</kbd>",
        "Finishes the command and puts you in its first pair of braces",
      ) +
        row("<kbd>Enter</kbd>", "Inside braces: on to the next pair, or out of the last one") +
        row(code("x^2"), "Bare maths in a sentence is recognised and set") +
        row(code("\\( … \\)"), "Maths inside a line, when you want to be exact") +
        row(code("\\[ … \\]"), "Maths on a line of its own") +
        row(code("$x$") + " " + code("$$x$$"), "The same two, if your fingers know LaTeX. Prices like $5 stay text") +
        row(code("# "), "Heading, also " + code("\\section{ }")) +
        row(code("% "), "Comment. It stays in the source and out of the page") +
        row(code("/math"), "Inserts a display equation") +
        row(code("/section"), "Inserts a section") +
        row(code("/list"), "Inserts a bullet list") +
        row(code("/enum"), "Inserts a numbered list") +
        row(code("/todo"), "Inserts a to-do that shows in the outline"),
    ),
    S(
      7,
      "symbols",
      "Symbols",
      "Type a backslash and the start of a name, then Tab. On this page, <kbd>y</kbd> copies the current one.",
      sym([
        ["\\frac{a}{b}", "fraction"],
        ["\\sqrt{x}", "root"],
        ["\\binom{n}{k}", "binomial"],
        ["\\sum_{i}^{n}", "sum"],
        ["\\prod_{i}^{n}", "product"],
        ["\\int_{a}^{b}", "integral"],
        ["\\oint_{C}^{}", "contour integral", "\\oint_{C}"],
        ["\\lim_{x \\to 0}", "limit"],
        ["\\infty", "infinity"],
        ["\\partial", "partial"],
        ["\\nabla", "nabla"],
        ["\\cdot", "dot"],
        ["\\times", "times"],
        ["\\pm", "plus or minus"],
        ["\\leq", "at most"],
        ["\\geq", "at least"],
        ["\\neq", "not equal"],
        ["\\approx", "roughly"],
        ["\\equiv", "equivalent"],
        ["\\sim", "similar"],
        ["\\in", "in"],
        ["\\subset", "subset"],
        ["\\cup", "union"],
        ["\\cap", "intersection"],
        ["\\forall", "for all"],
        ["\\exists", "there is"],
        ["\\to", "to"],
        ["\\Rightarrow", "implies"],
        ["\\mathbb{R}", "reals"],
        ["\\mathcal{L}", "script"],
        ["\\hat{x}", "hat"],
        ["\\vec{v}", "vector"],
        ["\\alpha", "alpha"],
        ["\\beta", "beta"],
        ["\\gamma", "gamma"],
        ["\\delta", "delta"],
        ["\\epsilon", "epsilon"],
        ["\\theta", "theta"],
        ["\\lambda", "lambda"],
        ["\\mu", "mu"],
        ["\\pi", "pi"],
        ["\\sigma", "sigma"],
        ["\\phi", "phi"],
        ["\\omega", "omega"],
        ["\\Omega", "Omega"],
      ]),
      "sym",
    ),
    S(
      8,
      "app",
      "The rest of the room",
      "On a Mac, use Cmd where this says Ctrl.",
      row(caps("Ctrl K"), "Every command, searchable") +
        row(caps("Ctrl ,"), "Preferences") +
        row(caps("Ctrl Shift C"), "Open or close the chat") +
        row(caps("Ctrl Shift V"), "Switch between source beside maths and maths in the source") +
        row(caps("Ctrl Shift D"), "Light or dark") +
        row("<kbd>?</kbd>", "The short version of this page, when the cursor is not in the note") +
        row(
          "History",
          "Earlier versions of the note. Compare one, restore it for everyone, or fork it into a new room.",
        ) +
        row(
          "Export",
          "LaTeX that opens in Overleaf, Markdown, or PDF. Any one equation as TeX, SVG or PNG.",
        ) +
        row(
          code("@vimothy"),
          "Asks an AI model from the chat. You see its change to the note first, and accept or reject it.",
        ),
      "prose",
    ),
    S(
      9,
      "data",
      "Your data, and the limits",
      "",
      row(
        "You are a guest",
        "No account. This browser remembers the rooms you can edit. Clear its site data and that access is gone, so keep the edit link.",
      ) +
        row(
          "30 days",
          "On the public beta, a room and its history are deleted from the server after 30 days. You can renew it, or choose an hour, a day or a week.",
        ) +
        row("Not for secrets", "Notes are stored on the server and are not end-to-end encrypted.") +
        row(
          "The assistant",
          "If you ask @vimothy, your note is sent to the AI service behind the model you pick.",
        ) +
        row(
          "Not Overleaf",
          "No projects, packages or bibliography. KaTeX draws the maths, not a full LaTeX. Work it out here and publish it there.",
        ) +
        row(
          "Not lervag/vimtex",
          `The <a href="https://github.com/lervag/vimtex">Vim plugin</a> has nearly the same name. For LaTeX inside Vim or Neovim, use that.`,
        ) +
        row(
          "Who made it",
          `<a href="https://github.com/boscochanam/VimTex">Bosco Chanam</a> made the original VimTex: the editor, the shared editing and the AI chat. This is a fork that builds on his work.`,
        ),
      "prose",
    ),
  ].join("\n");
}
