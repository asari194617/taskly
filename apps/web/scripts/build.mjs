import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import GithubSlugger from "github-slugger";
import MarkdownIt from "markdown-it";
import { build } from "vite";

const outDir = resolve("dist");
await build();
const template = await readFile(resolve(outDir, "index.html"), "utf8");

// Vite bundles a separate entry for build-time rendering. Only the generated
// HTML and client bundles go to Cloudflare.
const renderDir = await mkdtemp(resolve("node_modules", ".taskly-prerender-"));
try {
  await build({
    publicDir: false,
    build: { ssr: "scripts/prerender.tsx", outDir: renderDir, emptyOutDir: true },
  });
  const { prerender } = await import(pathToFileURL(resolve(renderDir, "prerender.js")).href);
  await prerender(template, outDir);
} finally {
  await rm(renderDir, { recursive: true, force: true });
}

const markdown = new MarkdownIt({ html: true, linkify: true });
markdown.core.ruler.push("heading-ids", (state) => {
  const slugger = new GithubSlugger();
  for (const [index, token] of state.tokens.entries()) {
    if (token.type !== "heading_open") continue;
    const heading = state.tokens[index + 1];
    const text = heading.children.map((child) => child.content).join("");
    if (token.tag === "h1") state.env.title ??= text;
    token.attrSet("id", slugger.slug(text));
  }
});
const archive = new URL("../src/pages/legal/", import.meta.url);
// Keep the archived Markdown intact. The English notice shares a paragraph with Japanese text.
const englishArchiveLine = /^(?:(?:Version|Effective date|Source|Archived from Notion): .+|An official version is provided in Japanese\. English is not available right now\.)$/gm;
for (const file of await readdir(archive)) {
  if (!file.endsWith(".md")) continue;
  const metadata = {};
  const source = await readFile(new URL(file, archive), "utf8");
  const body = markdown.render(source.replace(englishArchiveLine, '<span lang="en">$&</span>'), metadata);
  if (!metadata.title) throw new Error(`Missing document heading in ${file}`);
  const dir = resolve(outDir, "legal", file.slice(0, -3));
  await mkdir(dir, { recursive: true });
  await writeFile(
    resolve(dir, "index.html"),
    `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${markdown.utils.escapeHtml(metadata.title)} | Taskly ポリシーアーカイブ</title>
    <style>
      body { font-family: system-ui, sans-serif; max-width: 52rem; margin: 2rem auto; padding: 0 1rem; line-height: 1.8; }
      h1, h2 { line-height: 1.35; }
      a { color: #1558a6; overflow-wrap: anywhere; }
    </style>
  </head>
  <body><main>${body}</main></body>
</html>
`,
  );
}
