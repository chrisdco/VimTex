# Design & UX pass — public beta

Date: 2026-12-07 · Branch: `claude/design-pass-d685d9` (on top of `fix/cloudflare-launch-blockers`)

## How this was done

- Ran the app locally and walked every variant: **Studio Enhanced**, **Studio Basic**
  and **Forge**, at 1440×900, 1280×800, 375×812 (Pixel-class phone) and 320 px, in
  Studio dark and light.
- For each screen and state I ran a DOM audit in the page: every visible text node's
  contrast against its real (composited) background, interactive targets under
  24 px (desktop) / 44 px (phone), controls without an accessible name, and
  horizontal overflow. Keyboard paths were tested by tabbing through each dialog.
- I computed token contrast for all 14 Studio theme × appearance combinations from
  `app/studio-themes.css`, plus Forge's `:root` tokens.
- I treated everything as deliberate unless it was broken, inconsistent with a
  sibling that does the same job, failed WCAG AA, or leaked internal jargon. Those are
  **Part 1 (fixed)**. Anything that changes the look, the behaviour or the product is in
  **Part 2 (your call)**.

---

## Part 1 — Clear fixes (implemented on this branch)

Ordered by impact on a first-time visitor.

### 1. Dialogs didn't hold keyboard focus (every variant)

**What:** None of the modal dialogs moved focus in, kept it in, or gave it back.
- *Share* (Enhanced Morphing Modal): focus stayed on the dock button. Tab walked
  straight out to the page behind the blurred backdrop.
- *Welcome* dialog: focus stayed **in the editor behind it**. In Vim mode a keypress
  meant for the dialog edited the note. The editor also re-grabs focus when it
  remounts after the name gate.
- *Preferences* drawer, *Room settings*, *Snapshots*, *Pricing*, *New sheet*,
  *Templates*, *Cheatsheet*, Forge *command palette*: none trapped Tab, and none
  restored focus on close.

**Fix:** one shared hook, `lib/use-dialog-focus.ts`. It moves focus to `[data-autofocus]`
or the first control. It loops Tab and Shift+Tab inside the dialog. If something behind
the dialog grabs focus (such as the editor remounting), it pulls focus back, but it leaves
portaled menus and listboxes alone. On close it returns focus to the opener. It is
wired into `MorphingModal`, `Drawer` and the 10 basic dialogs. Share now opens on
*Copy edit link*, and Welcome opens on *Start editing*.
Morphing modals also gained an accessible name (`ariaLabel`: "Share room",
"Room settings"), and their backdrop button no longer sits in the tab order.

### 2. Send button squeezed to 10 px in narrow chat (Enhanced)

At 1280 px with Split and Chat open, the composer toolbar is about 198 px wide. The
model picker was `shrink-0` at 155 px, so the **Send button was crushed to 10×32 px**
and effectively vanished.
**Fix:** the picker wrapper is now `min-w-0`, `.vt-chat-model-picker` is `max-width: 100%`
(its label already ellipsizes), and Send is `shrink-0`.
(`components/chat/ChatModelPicker.tsx`, `EnhancedChatComposer.tsx`, `globals.css`)

### 3. Forge phone header: brand slid under the actions

At ≤479 px `.vt-header__brand` is absolutely centred, but Share + Σ + menu are now
174 px wide. At 375 px the brand (141–234 px) sat under Share (185–265 px), which made
"VimTex" unreadable and covered part of Share.
**Fix:** the brand stays in the flex row (left) at that breakpoint. It fits down to
320 px. (`app/globals.css`, `@media (max-width: 479px)`)

> ⚠️ This is the one place I changed a deliberate choice: `e2e/ux.spec.ts` asserted the
> centred brand. Centring can't fit at any phone width while Share shows its label (it
> overlaps at Pixel 7's 412 px too), so the test now asserts *no overlap* instead. To
> keep it centred instead, the alternative is icon-only actions plus the `VT` mark
> alone below 400 px. Say if you prefer that.

### 4. Enhanced dock covered content on phones

The floating dock (`.vt-studio-dock`, about 68 px including its offset) sits over the
workspace, but nothing reserved room for it:
- The preview had 16 px bottom padding, so its **last ~64 px could never scroll
  clear** (on the starter note, `E = mc²` stayed hidden).
- With Chat open on a phone, the **composer's model picker, mode button and hint row
  were under the dock**.

**Fix:** the workspace gets `data-studio-dock` (Enhanced only). `.cm-content` and
`.latex-preview` get `padding-bottom: calc(80px + safe-area)`, and on phones
`.vt-right-panel-content` gets 68 px. (`StudioShell.tsx`, `studio-theme.css`)

### 5. Dock tooltips stuck open after a tap

`.vt-dock-item:focus-within .vt-dock-tooltip` showed the tooltip whenever the
button had focus, and a tap leaves it focused. On phones, "Close chat (Ctrl+Shift+C)"
stayed pinned over the composer.
**Fix:** tooltips now show on `:focus-visible` (keyboard), and on `:hover` only under
`@media (hover: hover)`.

### 6. Contrast failures (WCAG AA 4.5:1 for body text)

**Light appearances reused the dark-theme status and syntax colours.**
`--success #6dba82`, `--warning #d4a843` and `--error #d47272` are about 2.1:1 on white.
This affected the editor's `^`/`_` operators (`.cm-latexOperator`), `&` alignment
(`.cm-latexAlign`), the Connected dot and errors.
Added `.ui-studio[data-vt-appearance="light"] { --success:#2c7343; --warning:#85600f; --error:#b03a3a }`
(≥4.8:1 on every light canvas).

**Secondary text tokens below 4.5:1.** I darkened or lightened each one the minimum
needed, keeping its hue (ratios are on canvas / card):

| Theme | Token | Before | After | Was |
|---|---|---|---|---|
| Forge (`:root`) | `--mute` | `#6e737a` | `#85898f` | 3.92 / **3.42** |
| Studio dark | `--body-mid`, `--mute` | `#7d8187` | `#82868c` | 5.06 / **4.49** |
| Studio light | `--body-mid`, `--mute` | `#6b7280` | `#636976` | **4.43** / 4.83 |
| Studio light | `--accent-breeze` (focus/links) | `#4a7ab0` | `#426c9c` | **4.09** |
| Cobalt dark | `--mute` | `#6e758a` | `#7c8295` | 4.25 / **3.85** |
| Cobalt light | `--body-mid`, `--mute` | `#6b7290` | `#616782` | **4.32** |
| Cobalt light | `--accent-breeze` | `#4f66c9` | `#4b61bf` | 4.70 (canvas-soft **4.4**) |
| Rose dark | `--mute` | `#9a6a80` | `#a3778b` | **4.38 / 3.98** |
| Rose light | `--accent-breeze` | `#db2777` | `#c6236c` | **4.29** |
| Grove dark | `--mute` | `#6e8674` | `#758c7b` | 4.80 / **4.26** |
| Grove light | `--body-mid`, `--mute`, `--accent-breeze` | `#5f7a66`, `#3d7a55` | `#566e5c`, `#3a7451` | **4.35** |
| Ocean dark | `--mute` | `#628498` | `#6a8a9d` | 4.80 / **4.25** |
| Ocean light | `--body-mid`, `--mute` | `#5a7a90` | `#516d81` | **4.17** |
| Ember dark | `--mute` | `#907058` | `#9b7e68` | **4.23 / 3.85** |
| Ember light | `--accent-breeze` | `#c25a20` | `#a74d1c` | **4.06** |
| Iris dark | `--mute` | `#8070a0` | `#8b7ca8` | **4.40 / 3.98** |

`DESIGN.md` is updated for the Forge `mute` value. After the change, the in-page audit
finds no failing text in any screen it checked.

### 7. Undefined tokens

- `--glow-breeze` doesn't exist. The name gate, *Save template* and *Template variables*
  inputs used `outline-none focus:shadow-[var(--glow-breeze)]`, so their only focus cue was
  a faint border change. They now get the app's standard `2px var(--focus)` focus-visible
  outline. The Room-settings password field and the Share link field got the same.
- `--danger` doesn't exist. Four places used it with three different fallback reds
  (`#ee6352`, `#b91c1c`). They now use `--error` / `text-error`.

### 8. Missing accessible names and semantics

| Control | Before | After |
|---|---|---|
| Name gate input | placeholder "e.g. Axion" only | `aria-labelledby` → "Display name" |
| Chat composer (Enhanced + Basic) | placeholder only | `aria-label="Chat message"` |
| Enhanced command palette search | placeholder only | `aria-label="Search commands"` |
| History "Name this version…" | placeholder only | `aria-label="Version name"` |
| Password gate | `<form aria-labelledby>`, no dialog role | `role="dialog" aria-modal` wrapper |
| Live/Split 1 px divider | a 1×28 px focusable button named "Switch to live view" (extra tab stop, invisible ring) | `tabIndex=-1`, `aria-hidden`: still a pointer shortcut; Live/Split cover keyboard |

### 9. History panel squeezed into two columns when narrow

At its default desktop width the right panel is about 230 px. `.vt-history-panel__body`
kept its 36% / 64% grid, so "No versions yet…" wrapped one word per line.
**Fix:** `.vt-history-panel` is an inline-size container, and below 400 px it stacks,
like the phone layout.

### 10. Wording that leaked internals or contradicted itself

| Where | Before | After |
|---|---|---|
| Preferences → Studio experience | "Basic keeps the simple, pre-BEUI interface" | "Basic keeps the simpler classic interface" |
| Room settings intro | "Optional PIN and absolute expiry (independent of idle GC)." | "Optional password and expiry. Idle rooms are still cleaned up on their own." |
| Password gate | "…is locked. Enter the PIN to join." (field is labelled *Password*) | "…is locked. Enter its password to join." |
| Expired screen | "Absolute TTL ended at … Create a new room from the home page to continue." (no way to get there) | "Its time limit ran out on … Start a new room to keep writing." + **Start a new room** button, matching *Access denied* and *Unavailable* |

### 11. Forge tab and export titles showed the heading marker

The starter note made the first tab read **"# VimTex"**. FORMAT.md already treats `#` lines
as headings (`.tex` export turns them into `\section*`). `deriveDocumentTitle` now drops a
leading `#`–`######` + space, which affects tab titles and the PDF print title.
Covered by `lib/document-title.test.mjs`.

### 12. Footer name chip too small to tap on phones

The Studio footer's name button was 39×17 px. It now has `py-3 -my-3`, so it measures
about 40 px tall with no visual change. `.vt-studio-footer__meta` uses
`overflow-x: clip; overflow-y: visible` so the taller hit area isn't cut off.

---

## Part 2 — Proposals

Each one changes the look, behaviour or product. **A–D were approved ("yes continue"),
and E–K after the second request for a full pass. All are implemented on this branch.**
L is still open.
Effort: S < ½ day, M ≈ 1 day, L = multi-day.

### A. One first-visit step instead of two (idea · S) — implemented
A new visitor on a phone meets **two modals in a row** (Display name, then Welcome)
before they see the editor. Merge them: name field at the top, the four tips below, one
**Start editing** button.

**Done:** on a first visit with no saved name, `NamePicker` takes a `welcome` prop. It is
titled *Welcome to VimTex*, with a "Your name" field and the tips below it
(`OnboardingSteps`, exported from `OnboardingDialog.tsx`), and one **Start editing**
button. That button saves the name, marks onboarding seen and focuses the editor. The
separate Welcome dialog still appears for someone who already has a name but hasn't
seen the tips. The joining-a-room flow for returning users is unchanged ("Join room").

```
Before                         After
┌ DISPLAY NAME ────────┐       ┌ WELCOME TO VIMTEX ──────────┐
│ [ e.g. Axion       ] │       │ Your name  [ e.g. Axion   ] │
│ (Join room)          │  ──►  │ Edit · Preview · Share ·    │
└──────────────────────┘       │ @vimothy  (one line each)   │
┌ WELCOME TO VIMTEX ───┐       │             (Start editing) │
│ Edit / Preview / …   │       └─────────────────────────────┘
│ (Start editing)      │
└──────────────────────┘
```

### B. Phones: one pane at a time when Chat opens (idea · M) — implemented
Studio stacks **editor + preview + chat** on a 375 px phone, so the editor gets about
2 lines. Forge already has bottom tabs. In Studio, opening Chat or History on a phone
could replace the preview (or show Editor | Preview | Chat as tabs) instead of adding a
third stack.

**Done (the "replace" option, not tabs):** the workspace carries `data-side-open` while
Chat or History is open. Below 768 px, the preview pane and its resize handle are hidden
then, and they come back when the panel closes. Desktop and tablet are unchanged.

### C. Phone touch targets to the documented 44 px (taste · S) — implemented
These pass WCAG AA (24 px) but miss DESIGN.md's "≥ 44px on mobile": Studio segmented
buttons (`.vt-segment__btn`) are **28 px** tall (header Live/Split and every Preferences
segment); chat icon buttons (Close, +, Send) are **32 px**; Forge footer chips are 24 px.
The proposal is `@media (pointer: coarse)` minimums of 36 px for segments and 40 px for
icon buttons, with the same visuals and just taller pills.

**Done:** under `@media (pointer: coarse)` only (mice are untouched), Studio segments
are 36 px tall. The chat Close, "+" and Send buttons and the Preferences close button
are 40 × 40. The block is at the end of `app/globals.css`. Forge's footer chips are still
24 px; I left them because Forge's footer is denser and the chips are secondary.

### D. Absolute line numbers in Standard mode (taste · S) — implemented
Relative numbers default **on** for everyone, including phones, which now default to
Standard keys. A new phone user sees a gutter reading `1 1 2 3 4…`, which looks like a
bug. Proposal: show relative numbers only in Vim mode, and keep the preference for Vim
users. (`e2e/editor-highlight.spec.ts` "relative line numbers" would need to set Vim
mode on the mobile project.)

**Done:** both shells pass `relativeLineNumbers && editorMode === "vim"` to the editor.
The preference is kept, and its description now reads "Show distance from the cursor
(Vim keys only)". The existing relative-numbers test already runs in Vim mode, so it
passes unchanged.

### E. Studio phone header: the Menu is off-screen (taste · S) — implemented
At 375 px the header toolbar scrolls sideways. **Menu** sits past the right edge and Σ is
cut in half, and nothing shows that the row scrolls. Options: a right-edge fade
(`mask-image`) to signal the scroll, or pin Menu next to the mode label.

```
VimTex                STANDARD        VimTex           STANDARD  ☰
[⇅ IMPORT & EXPORT][LIVE|SPLIT][Σ ─►  [⇅ IMPORT & EXPORT][LIVE|SPLIT][Σ]
```

### F. Share and Room settings follow light themes (consistency · S) — implemented
`MorphingModal` hard-codes `bg-[#0b0b0d]` with `white/[0.04–0.08]` overlays, and the
settings Select uses `bg-[#121214]`. In every light theme, Share and Room settings stay
near-black islands. It's readable, but it's the only surface that ignores the theme.
Proposal: map them to `--canvas-elevated` / `--hairline` / `color-mix(var(--ink) 4%)`.

### G. Show the Vim mode once (taste · S) — implemented
Studio desktop shows the mode twice: header (`NORMAL` beside the brand) and footer left.
Forge shows it once (footer). Keep the footer one.

### H. Quieter chat empty state (copy · S) — implemented
The empty chat says "Type @ to ask Vimothy" in the header subtitle, the placeholder,
*and* the hint line under the composer. Keep the hint line. Make "share the room link"
in the *You're the only one here* note a real button that opens Share.

### I. Preview font vs DESIGN.md (doc drift · decide) — implemented
DESIGN.md says the preview body is Geist 16 px / 1.7. Both Studio and Forge render
preview prose in mono. Decide which is intended, and I'll align the doc or the CSS.

### J. Render `#` headings in the preview (idea · M) — implemented
The starter note's first line shows literally as `# VimTex` in the preview, which is the
first thing a new visitor reads. Export already maps `#` → `\section*`. Rendering them as
headings in the preview (and Live) would make the starter note look finished, and the
format would match its own export.

### K. "Time to live" → "Expires" (copy · S) — implemented
Room settings field label. Same meaning, no jargon.

### L. Bigger ideas
- **Presence in the header:** small avatar stack of peers (already in collab state)
  instead of only "1 online" in the footer. It makes the live-collab promise visible.
- **Starter templates on first visit:** an empty-room picker (Homework, Lecture notes,
  Derivation) behind *New sheet*, so the blank state teaches the format.
- **Reduced-motion audit of Enhanced:** BEUI respects `prefers-reduced-motion` in most
  places, but the dock magnification and bloom menu haven't been checked yet.

---

---

## Part 3 — Full pass: look, speed and hosting (2026-12-23)

### What changed on screen
- **E:** *Import & Export* is icon-only below 640 px, so Menu fits. Its accessible name is unchanged.
- **F:** Share and Room settings use theme tokens and render inside `.ui-studio`.
- **G:** the mode shows in the footer on desktop, in the header on phones.
- **H (Enhanced):** one @vimothy hint instead of three, and *Share the room* is a button.
- **I:** the preview uses Geist 16/1.7, as DESIGN.md says. Mono stays the source's voice.
- **J:** headings render in preview and PDF, are bold in the editor, and fill the outline.
- **Preview width:** 42% of the window instead of a fixed 400 px. A width someone dragged
  is kept; exactly 400 is treated as "never resized", because the old default was saved.
- **Bare math:** `\,` and `dx` no longer cut an equation in two (the starter note did this).
  `\%` in prose is a percent sign, no longer the start of a comment.
- **Contrast:** `\frac`-style commands in the editor are brighter.
- OpenCode and OpenAI logos no longer vanish on light themes.

### Speed and memory
Measured on a production build, compressed, first load until the editor is usable:

| | Before | After |
|---|---|---|
| Studio scripts | 575.5 KB | 532.5 KB |
| Studio fonts | 144.1 KB | 100.5 KB |
| Forge scripts | 559.9 KB | 459.1 KB |
| Editor visible (six pages at once, one local run each) | 1.7–2.2 s | 1.2–1.3 s |

- Only the shell in use loads. Dialogs, palettes, chat and history load on demand and are
  fetched in the background 4 s after start (skipped on data saver).
- KaTeX output is cached per equation (500 entries), a note is parsed once per change, and
  the preview replaces only changed blocks.
- The highlighter works on visible lines only. Moving the caret or scrolling no longer
  re-renders the whole shell.

### Hosting
- Home and room links are static pages (see DEPLOYMENT_ARCHITECTURE.md).
- **Presence bug fixed in the Worker:** one person leaving cleared everyone's cursors and
  names until they renewed. Covered by unit tests and `npm run smoke:cf`.
- The rate limiter in `proxy.ts` drops finished entries instead of growing forever.

### Left alone
- L (header avatars, template picker on first visit): new features, not fixes.
- Unused vendored BEUI files (`agents/file-diff`, `tool-result`, `prompt-input`) and
  `shiki`: they don't reach the browser, so removing them only tidies the repo.

---

## Not changed on purpose

- Studio's uppercase mono pill captions, near-black canvas, mesh atmosphere, 36 px Studio
  touch-min and Forge's animated `VT` mark. These differ from DESIGN.md (the Forge doc),
  but UI_VARIANTS.md treats them as Studio's own language.
- Basic Share as a popover vs Enhanced as a modal: this is the documented variant split.

## Verification

- `npm run typecheck`, `npm run lint` (0 errors; existing warnings only) and `npm test`
  (221, including 3 new title tests) pass.
- `npx playwright test` (desktop + Pixel 7) against a production build, after A–D:
  **148 passed, 22 skipped, 0 failed.** That includes the new `e2e/design-pass.spec.ts`,
  which covers the merged welcome step, the Share Tab trap and focus return, Send width
  in a narrow chat panel, the phone chat replacing the preview above the dock, 36 px
  segments on touch, and absolute numbers in Standard mode. Its skips are the
  desktop-only and phone-only halves.
- Part 3: typecheck, lint (0 errors), 230 unit, 8 Worker tests and `smoke:cf` pass. Playwright: 176 tests, 153 passed, 23 skipped.
- Note: `npm run start` hard-codes `PORT=3001`, so `PLAYWRIGHT_PORT` alone can't move the
  e2e server; I started it on 3012 by hand.
- Checked in the browser before A–D (later covered by the e2e spec instead): first-visit
  focus flow (then name, then Welcome, then editor; now one step); Share
  modal Tab loop and focus return; dock clearance on a phone; Forge header at 375 and
  320 px; Send visible at 1280 px; History stacking; audit clean in Studio dark and light.
