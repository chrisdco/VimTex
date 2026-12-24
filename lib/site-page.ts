import { readFile } from "node:fs/promises";
import path from "node:path";
import { siteUrl } from "./launch-config";

/**
 * The finished pages in public/ (made by site/build.mjs) plus what a shared
 * link needs. Preview pictures must have a full address, which is only known
 * here, while the site is being built for a host.
 */
export async function sitePage(name: "welcome" | "manual"): Promise<Response> {
  const html = await readFile(
    path.join(process.cwd(), "public", `${name}.html`),
    "utf8",
  );
  return new Response(withPreview(html, `/${name}`, siteUrl(process.env)), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export function withPreview(html: string, pathname: string, site: string): string {
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "VimTex";
  const description =
    html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
  const tags = [
    `<link rel="canonical" href="${site}${pathname}">`,
    `<link rel="icon" href="/icon" type="image/png">`,
    `<link rel="apple-touch-icon" href="/apple-icon">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="VimTex">`,
    `<meta property="og:title" content="${title.replace(/"/g, "&quot;")}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${site}${pathname}">`,
    `<meta property="og:image" content="${site}/opengraph-image">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join("\n");
  // A function, so "$" in the page's own text is never read as a pattern.
  return html.replace("</title>", () => `</title>\n${tags}`);
}
