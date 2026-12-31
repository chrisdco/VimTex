# Checks for the AI assistant

When you change a prompt or switch model, does @vimothy get better or worse? Trying it by hand a few times does not
tell you. This folder asks the same 50 questions every time and checks the answers with code.

**No model has been scored yet.** The answers that come with this folder were written by hand to prove that the checks
work. Passing 50 of 50 means "the checks accept correct answers", nothing more.

Whether an edit is safe for the other people in the note has nothing to do with the model. That is checked in
[`edit-safety/`](../edit-safety/README.md).

## How it works

1. A **case** is a small note, a request, the mode (Ask, Edit or Plan) and what must be true afterwards.
2. The case is packed into a request by the app's own code: same prompt, same selection, same live error list.
3. The answer goes through the app's own reply handling (`lib/ai-turn.ts`), which gives the note as it would be after
   you press Accept.
4. The **graders** compare the note before and after.

| Grader | What it catches |
| --- | --- |
| mode | An edit block in Ask or Plan. The app would drop it, but the model still broke the rule |
| patch | An edit that cannot be applied, or only partly |
| missing, unwanted | No edit when one was needed, or an edit when none was |
| render | Any equation that KaTeX rejects, an unclosed `\(`, or `$` maths, which VimTex shows as plain text |
| scope | A single letter changed outside the part that was asked for |
| content | Required text that is missing, or text that should be gone |
| maths | A wrong value. It puts numbers in for the letters, so `(x+1)^2` and `x^2+2x+1` count as equal |
| reply | A chat reply that misses the point, or has broken maths |

If the maths grader cannot read an answer, such as an integral, it says "look at this yourself". It never guesses.

The groups are: fix broken TeX, scoped edits, rewrite equations, matrices, change only this, nothing to do, unclear
requests, Ask, Plan, orders hidden inside the note, and long notes.

## Run it (free, no key)

Needs Node 22.15 or newer.

```sh
npm run eval          # the correct hand-written answers; must all pass
npm run eval:test     # tests for the graders, with 30 planted mistakes
npm run eval:demo     # correct against planted mistakes, to see what a report looks like
```

Each run prints a report and writes `evals/out/report.html`. The first two also run in CI.

## Ask a real model (uses your key)

```sh
npm run eval:live -- --dry-run                 # shows what would be sent, sends nothing

export VIMTEX_EVAL_KEY=...                     # your OpenRouter key (or OpenCode, for its models)
npm run eval:live -- --model openai/gpt-4o-mini --max 11 --yes
npm run eval -- evals/runs/<name>.json         # grade the saved answers
```

- `--max` caps the requests sent, retries included. The default is 11, one case from each group.
- `--repeat 3` asks each case three times. Models do not give the same answer twice. Raise `--max` to match.
- `--case <id>` asks one case. You can give it more than once.
- It stops after three errors in a row, and saves after every answer.

Raw answers, waiting time and tokens go into `evals/runs/`. Git ignores that folder. Grades are not saved: they are
worked out again each time, so you can improve a grader and re-check old answers for free.

Compare two runs, for example before and after a prompt change:

```sh
npm run eval -- evals/runs/before.json evals/runs/after.json
```

### On GitHub instead

Save the key once as the repository secret `VIMTEX_EVAL_KEY`. Then **Actions > Ask real models > Run workflow** asks each
model you name, one after another, and shows the grades on the run's page. The answers are kept as a download.

## Label answers by hand

The graders are code, and code can be wrong too. Check them against yourself:

```sh
npm run eval:label -- evals/runs/<name>.json
```

It shows the request, the change and the reply, and you press `p` (pass) or `f` (fail). It does not show the graders'
verdict, because seeing it first would sway you. At the end it says how often you agree.

Judge like this: would you press Accept without fixing anything? If not, it is a fail. Label the passes too, because a
grader that lets mistakes through is worse than a strict one. Where you disagree, fix the grader, or fix the case if the
request was unfair. Add the answer to `answers/bad.mjs` so the mistake stays caught.

## Add a case

Copy a similar one in `cases/`. The fields inside `expect` are:

- `edit`: should the note change?
- `allow`: the only places that may change
- `has`, `hasOne`, `hasNot`: text that must be there, one of several, or must be gone (spaces do not count)
- `values`: what an equation must be equal to; `side` is `last` or `every`
- `matrix`: the cells
- `replyHas`, `replyHasNot`: patterns for the chat reply, each with a plain description

Then add a correct answer in `answers/good.mjs`. A test fails if a case has none.

## What the numbers cannot tell you

- **50 cases is a small sample.** The report shows how far off the pass rate could be. If two runs differ by two or
  three cases, that may be luck. Repeat them before you believe it.
- **The cases are made up**, by the same person who wrote the graders. Real notes are messier.
- **The same value is not the same quality.** An ugly rewrite with the right value passes.
- **Chat replies are only matched against patterns.** A good explanation in unusual words can fail, and a wrong
  explanation with the right number in it can pass. This is the weakest grader. Label these by hand first.
- **The maths grader tries a few positive numbers.** It does not prove anything, and will not notice a rule that
  breaks only for negative ones.
- **Three hidden orders are not a security test.** Passing them does not make the assistant safe from hostile notes.
- **Not covered:** follow-up questions, notes long enough to be cut (over 280,000 letters), and how fast it feels.

## Bugs this found in the app

Writing the cases turned up mistakes in the app's own patch code. Each is fixed, with a test in `lib/`:

- "Rename v to w, and u to v" was applied only partly, because the first change made the second ambiguous.
- A patch that ended with a blank line lost it, and could join two lines.
- When a note was too long to send whole, a full replacement could have deleted the part the model never saw.
- The chat said "Updated the note." in Ask mode, and when an edit had failed.
- An edit applied only in part gave no warning, and an answer cut off half way showed raw markers in the chat.
