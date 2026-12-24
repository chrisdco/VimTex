import { equationToPngBlob } from "../equation-image.ts";
import type { CaptionPart } from "./find.ts";
import { MARK_COLOR } from "./line.ts";
import { lineAt, planVideo } from "./video-plan.ts";

/** Records a derivation as a video, in the browser and in real time. */

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const MARGIN = 80;
const NOW_Y = 350;
const ABOVE_Y = 150;
const WORDS_Y = 550;
const LINE_HEIGHT = 40;
const DIMMED = 0.4;

export type VideoLine = {
  tex: string;
  /** The same line with what changed coloured in. */
  marked: string | null;
  caption: CaptionPart[];
  words: string;
  slip: string;
};

// H.264 opens nearly everywhere. Other codecs inside an mp4 often do not, so
// WebM comes before an mp4 of unknown make.
const TYPES = [
  "video/mp4;codecs=avc1.42E01F",
  "video/mp4;codecs=avc1",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
];

function videoType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  if (!("captureStream" in HTMLCanvasElement.prototype)) return null;
  return TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export const canSaveVideo = () => videoType() !== null;

async function equationPicture(tex: string, display: boolean): Promise<ImageBitmap> {
  const wrapper = document.createElement("div");
  wrapper.dataset.tex = tex;
  if (display) wrapper.className = "katex-display-wrap";
  wrapper.style.cssText = `position:fixed;visibility:hidden;font-size:${display ? 24 : 13}px`;
  document.body.appendChild(wrapper);
  try {
    return await createImageBitmap(await equationToPngBlob(wrapper));
  } finally {
    wrapper.remove();
  }
}

type Token = { width: number; text?: string; picture?: ImageBitmap; space: boolean };
type Row = { tokens: Token[]; width: number };
type Scene = { plain: ImageBitmap; marked: ImageBitmap; rows: Row[]; slip: Row[] };

const FONT = "28px system-ui, sans-serif";

/** Breaks a caption into centred rows, with maths kept as pictures. */
async function layOut(ctx: CanvasRenderingContext2D, parts: CaptionPart[]): Promise<Row[]> {
  ctx.font = FONT;
  const gap = ctx.measureText(" ").width;
  const rows: Row[] = [{ tokens: [], width: 0 }];
  let space = false;
  const add = (token: Omit<Token, "space">) => {
    let row = rows[rows.length - 1]!;
    if (row.tokens.length && row.width + gap + token.width > WIDTH - MARGIN * 2) {
      row = { tokens: [], width: 0 };
      rows.push(row);
    }
    const spaced = space && row.tokens.length > 0;
    row.tokens.push({ ...token, space: spaced });
    row.width += token.width + (spaced ? gap : 0);
    space = false;
  };
  for (const part of parts) {
    if (part.math) {
      const picture = await equationPicture(part.text, false).catch(() => null);
      if (picture) add({ width: picture.width, picture });
      else add({ width: ctx.measureText(part.text).width, text: part.text });
      continue;
    }
    for (const piece of part.text.split(/(\s+)/)) {
      if (!piece) continue;
      if (piece.trim()) add({ width: ctx.measureText(piece).width, text: piece });
      else space = true;
    }
  }
  return rows.filter((row) => row.tokens.length);
}

function drawRows(ctx: CanvasRenderingContext2D, rows: Row[], top: number, color: string) {
  ctx.font = FONT;
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const gap = ctx.measureText(" ").width;
  rows.forEach((row, i) => {
    const y = top + i * LINE_HEIGHT;
    let x = (WIDTH - row.width) / 2;
    for (const token of row.tokens) {
      if (token.space) x += gap;
      if (token.picture) ctx.drawImage(token.picture, x, y - token.picture.height / 2);
      else ctx.fillText(token.text!, x, y);
      x += token.width;
    }
  });
}

function drawLine(ctx: CanvasRenderingContext2D, picture: ImageBitmap, y: number, size: number) {
  const fit = Math.min(1, (WIDTH - MARGIN * 2) / picture.width, 220 / picture.height) * size;
  const [w, h] = [picture.width * fit, picture.height * fit];
  ctx.drawImage(picture, (WIDTH - w) / 2, y - h / 2, w, h);
}

function draw(ctx: CanvasRenderingContext2D, scenes: Scene[], at: number, shown: number) {
  const ease = shown * shown * (3 - 2 * shown);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // The pictures have white paper, which must not cover what is behind it.
  ctx.globalCompositeOperation = "multiply";
  const [now, above, gone] = [scenes[at]!, scenes[at - 1], scenes[at - 2]];
  if (gone && ease < 1) {
    ctx.globalAlpha = DIMMED * (1 - ease);
    drawLine(ctx, gone.plain, ABOVE_Y - 60 * ease, 0.7);
  }
  if (above) {
    ctx.globalAlpha = 1 - (1 - DIMMED) * ease;
    drawLine(ctx, above.plain, NOW_Y + (ABOVE_Y - NOW_Y) * ease, 1 - 0.3 * ease);
  }
  ctx.globalAlpha = ease;
  drawLine(ctx, now.marked, NOW_Y, 1);
  drawRows(ctx, now.rows, WORDS_Y, "#444444");
  drawRows(ctx, now.slip, WORDS_Y + now.rows.length * LINE_HEIGHT, "#9a5b00");
}

export async function recordVideo(
  lines: VideoLine[],
  { speed, signal, onProgress }: {
    speed: number;
    signal: AbortSignal;
    /** From 0 to 1. */
    onProgress: (done: number) => void;
  },
): Promise<{ blob: Blob; name: string }> {
  const type = videoType();
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!type || !ctx) throw new Error("This browser cannot record video");

  const scenes: Scene[] = [];
  for (const line of lines) {
    signal.throwIfAborted();
    const plain = await equationPicture(line.tex, true);
    // Pictures miss the page styles that recolour the mark, so colour it here.
    const marked = line.marked
      ? await equationPicture(line.marked.replaceAll(MARK_COLOR, "#1d5fd1"), true).catch(() => plain)
      : plain;
    const rows = await layOut(ctx, line.caption);
    const slip = line.slip ? await layOut(ctx, [{ text: line.slip, math: false }]) : [];
    scenes.push({ plain, marked, rows, slip });
  }
  signal.throwIfAborted();

  const plan = planVideo(
    lines.map((l) => ({ tex: l.tex, words: `${l.words} ${l.slip}`.trim() })),
    speed,
  );
  draw(ctx, scenes, 0, 0);
  const stream = canvas.captureStream(FPS);
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_500_000 });
  const chunks: Blob[] = [];
  let timer = 0;
  const stop = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onstop = () => resolve();
      recorder.onerror = () => reject(new Error("Recording failed"));
      signal.addEventListener("abort", stop, { once: true });
      recorder.start(1000);
      const began = performance.now();
      timer = window.setInterval(() => {
        const ms = performance.now() - began;
        const { at, shown } = lineAt(plan, ms);
        draw(ctx, scenes, at, shown);
        onProgress(Math.min(1, ms / plan.total));
        if (ms >= plan.total) stop();
      }, 1000 / FPS);
    });
  } finally {
    window.clearInterval(timer);
    signal.removeEventListener("abort", stop);
    stream.getTracks().forEach((track) => track.stop());
    for (const { plain, marked, rows } of scenes) {
      for (const picture of [plain, marked]) picture.close();
      for (const row of rows) for (const token of row.tokens) token.picture?.close();
    }
  }
  signal.throwIfAborted();
  const blob = new Blob(chunks, { type: type.split(";")[0] });
  if (!blob.size) throw new Error("Recording failed");
  return { blob, name: `derivation.${type.startsWith("video/mp4") ? "mp4" : "webm"}` };
}
