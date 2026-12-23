// Small helpers for writing answers by hand in the exact format the app expects.
export const patch = (say, ...changes) =>
  [
    say,
    "",
    "@@@PATCH",
    ...changes.flatMap(([find, then]) => ["@@@FIND", find, "@@@THEN", then]),
    "@@@END",
  ].join("\n");

export const wholeNote = (say, text) => `${say}\n\n@@@DOCUMENT\n${text}\n@@@END`;
