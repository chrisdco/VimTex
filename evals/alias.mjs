// Lets plain Node load the app's own files, which import each other as "@/lib/…"
// or without the ".ts".
// Used as: node --experimental-strip-types --import ./evals/alias.mjs <file>
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    const parent = context.parentURL;
    const inApp = specifier.startsWith("@/");
    const bare = /^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier) && /\.tsx?$/.test(parent ?? "");
    if (!inApp && !bare) return next(specifier, context);
    const base = inApp
      ? new URL(specifier.slice(2), root).href
      : new URL(specifier, parent).href;
    const file = [".ts", ".tsx", "/index.ts", ""]
      .map((end) => base + end)
      .find((url) => existsSync(fileURLToPath(url)));
    return next(file ?? base, context);
  },
});
