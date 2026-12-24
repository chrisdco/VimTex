# Check steps

Check steps looks at a derivation in the preview and says, beside each line, whether it seems to follow from the line
before. It works by trying numbers. It runs in the browser: no AI, no network, and nothing leaves the page.

It is off until you turn it on, with **Check steps** at the top of the preview or "Check steps: turn on or off" in the
command palette. The choice stays on your device.

## What it reads

A derivation is a run of display equations (`\[ … \]`), or the rows of an `align`, `aligned`, `gather` or `split` block
inside one. Plain linking words between equations ("so", "then", "which gives") keep a derivation going. Any other
sentence ends it. Inline maths and maths typed without `\[ \]` are not checked. Marks show in the preview, so not in Live view.

The first line has nothing before it, so it gets no mark.

## The three answers

| Mark | Words | What it means |
| --- | --- | --- |
| `=` | Holds at every point tried | Both sides gave the same number at every point where both have a value. |
| `≠` | Does not hold, for example at x = 2: 9 and 5 | You can check that example by hand. |
| `?` | Can't check this one | It could not read the line, or was not sure enough. The reason follows. |

Hover, focus or tap a mark to read the words. Screen readers get the same words.

## What it cannot tell you

- **It does not show that a step is true for every number.** It tries up to 48 fixed points, for real numbers only.
- **It does not find missing solutions.** For `x^2 = 4` then `x = 2` it only says that 2 fits. It says there may be others.
- **It does not judge the reasoning.** A line can hold and still not be a sensible next step.
- **It does not know what your letters mean.** Matrices, sets, vectors and complex numbers written as plain letters are
  read as ordinary numbers. `(A+B)^2 = A^2 + 2AB + B^2` holds for numbers, but not for matrices.
- **It judges each line only against the one before.** After a slip, later lines can still hold.

## When it stays on "can't check"

A wrong "does not hold" is worse than no answer, so it holds back when:

- the maths is outside what it reads: integrals, sums, limits, derivatives, matrices, `f(x)`, `\pm`, inequalities;
- the text can be read in two ways: `1/ab`, `\sin x / 2`, `2\frac{1}{2}`, `|A|`, `a \times b`, `\sin 30` (degrees?);
- letters appear or disappear, so a value may have been put in;
- another line or sentence says something about the same letters, such as `x^2 + y^2 = 1` or "take x = 2";
- it holds at some points and not at others, as with `\sqrt{x^2} = x`;
- the numbers are close enough to be rounding, as with `\pi = 3.14`;
- two equations could simply be two separate equations, such as a pair to solve together.

`\log` with no base is tried as base e, 10 and 2. The mark says so if it holds only for 10 or 2.

It can still be mistaken. Conditions given only in words, such as "on the unit circle" or "these are all whole numbers", are not
understood. If a note mentions words such as "matrix", "modulo" or "vector", no `≠` marks are shown in it.

## Limits

Notes over 60,000 characters are skipped, and checking stops after 150 lines. Lines over 600 characters, or with more than
8 letters, are not checked. Checking waits 400 ms after typing stops, and only changed pairs are worked out again.

## Code

- `lib/check-steps/tex-math.ts`: reads TeX into a tree and works it out with a bound on rounding error. No `eval`.
- `lib/check-steps/compare.ts`: tries two expressions at the same points.
- `lib/check-steps/derivation.ts`: finds derivations and decides what may be said.
- `lib/check-steps/marks.ts`, `components/CheckSteps.tsx`: the marks and their words.
- `lib/check-steps-true-rewrites.test.mjs`: makes thousands of true steps, none of which may be marked as not holding.
