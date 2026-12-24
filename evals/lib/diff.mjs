import { diffLines } from "@/lib/text-diff";

/** Changed lines with two lines around them, as [{ mark: "+" | "-" | " " | "…", text }]. */
export function shortDiff(before, after) {
  const mark = { add: "+", del: "-", same: " " };
  const diff = diffLines(before, after);
  const out = [];
  let skipped = false;
  diff.forEach((line, at) => {
    const near = diff.slice(Math.max(0, at - 2), at + 3).some((l) => l.kind !== "same");
    if (!near) {
      skipped = true;
      return;
    }
    if (skipped && out.length) out.push({ mark: "…", text: "" });
    skipped = false;
    out.push({ mark: mark[line.kind], text: line.text });
  });
  return out;
}
