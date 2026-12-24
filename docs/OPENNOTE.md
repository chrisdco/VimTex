# What VimTex takes from OpenNote

OpenNote was an AI notebook for students. Its team joined Reducto on 6 May 2026
and the app was shut down, so nobody can try it any more. This page is drawn
from its own posts, not from using the product.

Sources: [the closing note](https://www.opennote.com/),
[Introducing Galileo](https://www.opennote.com/blog/introducing-feynman) (Jan 2025),
[Galileo-2](https://www.opennote.com/blog/feynman-2) (Apr 2025),
[Building Index](https://www.opennote.com/blog/index-search) (Nov 2025).

## Why it felt smooth

1. **The model filled in blocks; the app drew them.** Replies came in a small
   XML format of their own with typed parts: text, graph, code, action. The look
   came from OpenNote's components, so it was the same every time.
2. **A few directed jobs, not one blank box.** Solve, search, visualise,
   practise. Each had its own steps and its own place on the page.
3. **You could see what it was doing.** Answers streamed, and Galileo-2 showed
   more of the work behind them.
4. **AI did things on the page**, such as changing a graph, not only talking.
5. **Speed was a feature.** They bought it with a fast model host and search
   that had to answer in milliseconds.

## What we do with each

| OpenNote | VimTex |
|---|---|
| Typed blocks | Practice answers use a plain, fixed format that we draw. A badly formed reply still reads as a normal message |
| Problems with progress | `/practice`: problems from the page, with folded hints and answers |
| Flashcards | Test yourself: questions made from your own note by rules, no AI |
| Streamed answers | Half-written maths and Markdown never show raw |
| Graphs (Desmos) | A Graph button under `y = f(x)`, with sliders for the other letters. Drawn by us, no Desmos |
| Lecture videos | Play steps: a derivation one line at a time, saved as a video by the browser. No server. Made-up animations are in issue #203 |
| Whiteboard | Small shared sketches inside the note, for the diagram you can't type |
| Memory of the student | Only what you missed, on your own device |
| Search over all notes | Later, once people have many rooms |

## Where we differ

OpenNote was for studying after class, with AI in front. VimTex is for writing
maths live, together, as fast as the lecturer. Study tools are allowed in when
they start from the note you already have and work without setting anything up.
