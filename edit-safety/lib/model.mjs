// A stand-in for the model. It says nothing until the test tells it to, so a
// test can decide what happens in the note before, during and after the answer.
let count = 0;
const waiting = [];

globalThis.fetch = async (_url, { signal } = {}) => {
  const body = waiting.shift();
  if (!body) throw new Error("No answer was set up for this request");
  const stop = () => body.fail(new DOMException("Aborted", "AbortError"));
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop);
  return new Response(body.stream, { headers: { "Content-Type": "text/plain" } });
};

export function holdModel() {
  let controller;
  const stream = new ReadableStream({ start: (c) => { controller = c; } });
  const encoder = new TextEncoder();
  let open = true;
  const fail = (error) => {
    if (open) controller.error(error);
    open = false;
  };
  waiting.push({ stream, fail });
  return {
    id: (count += 1),
    /** Send part of the answer. */
    say: (text) => controller.enqueue(encoder.encode(text)),
    /** End the answer, finished or not: a dropped server looks the same. */
    end: () => {
      if (open) controller.close();
      open = false;
    },
    loseConnection: () => fail(new TypeError("network error")),
  };
}

/** An answer in the app's edit format. Takes [find, replacement] pairs. */
export const patch = (...pairs) =>
  `Done.\n\n@@@PATCH\n${pairs.map(([find, then]) => `@@@FIND\n${find}\n@@@THEN\n${then}\n`).join("")}@@@END`;
