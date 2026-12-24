// Builds the front page and the manual into public/ as single files that load nothing else.
// Usage: npm run build:site   (run it after changing anything in site/, then commit public/*.html)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const here = import.meta.dirname;
const VT = path.dirname(here);
const req = createRequire(path.join(VT, "package.json"));
const katex = req("katex");
const esbuild = req("esbuild");

const font = (family, file, weight, style = "normal") =>
  `@font-face{font-family:"${family}";font-weight:${weight};font-style:${style};font-display:swap;src:url(data:font/woff2;base64,${fs.readFileSync(path.join(here, "fonts", file + ".woff2"), "base64")}) format("woff2")}`;

function katexCss(html) {
  // keep a KaTeX font only when the page can use it; html===null keeps the everyday set for live typing
  const live = ["Main-Regular","Main-Bold","Main-Italic","Math-Italic","AMS-Regular","Caligraphic-Regular","Size1-Regular","Size2-Regular","Size3-Regular","Size4-Regular"];
  let css = fs.readFileSync(path.join(VT, "node_modules/katex/dist/katex.min.css"), "utf8");
  return css.replace(/@font-face\{[^}]*\}/g, (f) => {
    const n = f.match(/fonts\/KaTeX_([\w-]+)\.woff2/)[1];
    if (!live.includes(n)) return "";
    if (html !== null) {
      const need = { "AMS-Regular": /amsrm|mathbb/, "Caligraphic-Regular": /mathcal/, "Main-Bold": /mathbf/, "Main-Italic": /mathit"/, "Size1-Regular": /size1|small-op/, "Size2-Regular": /size2|large-op/, "Size3-Regular": /size3/, "Size4-Regular": /size4|delimsizinginner/ }[n];
      if (need && !need.test(html)) return "";
    }
    return f.replace(/src:[^}]*/, `src:url(data:font/woff2;base64,${fs.readFileSync(path.join(VT, "node_modules/katex/dist/fonts/KaTeX_" + n + ".woff2"), "base64")}) format("woff2")`);
  });
}

const tex = (s, d) => katex.renderToString(s, { displayMode: d, throwOnError: true });

async function bundle(entry) {
  const r = await esbuild.build({
    entryPoints: [path.join(here, entry)],
    bundle: true, minify: true, write: false, format: "iife", target: "es2022",
    alias: { "@": VT }, logLevel: "warning", legalComments: "none",
  });
  return r.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
}

for (const p of ["welcome", "manual"]) {
  let h = fs.readFileSync(path.join(here, p + ".html"), "utf8");
  if (p === "manual") h = h.replace("<!--MANUAL-->", (await import("./manual.mjs")).manual(tex));
  h = h.replace(/\[\[(D?)TEX ([\s\S]*?)\]\]/g, (_, d, s) => tex(s, !!d));
  const live = h.includes("{{js ");
  h = h.replace(/\{\{font "([^"]+)" (\S+) (\d+) ?(\w*)\}\}/g, (_, a, b, c, d) => font(a, b, c, d || "normal"));
  h = h.replace("{{katex}}", () => katexCss(live ? null : h));
  for (const m of [...h.matchAll(/\{\{js (\S+)\}\}/g)]) {
    const js = await bundle(m[1]);
    h = h.replace(m[0], () => js);
  }
  fs.writeFileSync(path.join(VT, "public", p + ".html"), h);
  console.log(p, Math.round(h.length / 1024) + " KB");
}
