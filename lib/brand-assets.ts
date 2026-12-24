import { readFile } from "node:fs/promises";
import path from "node:path";

export const BRAND_COLORS = {
  canvas: "#111214",
  ink: "#e8eaed",
  body: "#b4b8be",
  mute: "#6e737a",
  success: "#6dba82",
} as const;

let monoFontCache: Buffer | null = null;

/**
 * Read from the repo, not a font CDN: the icons and share picture are drawn
 * during the build, so a CDN hiccup would fail the whole deploy.
 * (The image renderer can't read woff2, hence the woff copy.)
 */
export async function getBrandMonoFont(): Promise<Buffer> {
  monoFontCache ??= await readFile(
    path.join(process.cwd(), "app/fonts/jetbrains-mono-latin-600-normal.woff"),
  );
  return monoFontCache;
}
