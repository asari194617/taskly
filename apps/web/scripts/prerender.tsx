import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import App from "@/App";
import { pageMetadata, routes } from "@/routes";

function PageMetadata({ path }: { path: string }) {
  const { title, description, canonical } = pageMetadata(path);
  const image = "https://cdn.taskly.iy0306.com/assets/thumbnail-dark.webp";
  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="Taskly" />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={image} />
      <meta property="og:image:type" content="image/webp" />
      <meta property="og:locale" content="ja_JP" />
      <meta property="og:url" content={canonical} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={image} />
      <link rel="canonical" href={canonical} />
      {(path === "/" || path.startsWith("/guide")) && (
        <>
          <meta name="agent:endpoint" content={`${new URL(canonical).origin}/.well-known/search?q={query}`} />
          <meta name="agent:method" content="GET" />
          <meta name="agent:instructions" content="Search public Taskly guides by keyword." />
          <meta name="agent:documentation" content={new URL("/guide/", canonical).href} />
          <script type="module" src="/agent-search.js"></script>
        </>
      )}
    </>
  );
}

export async function prerender(template: string, outDir: string) {
  for (const [path, route] of routes) {
    const { default: Page } = await route.load();
    const content = renderToString(
      <StaticRouter location={path}>
        <App initial={{ path, component: Page }} />
      </StaticRouter>,
    );
    const html = template
      .replace(
        '<html lang="ja">',
        route.workspace ? '<html lang="ja" class="workspace-page">' : '<html lang="ja">',
      )
      .replace('<div id="app"', `<div id="app" data-page="${path}"`)
      .replace("<!--page-metadata-->", () => renderToStaticMarkup(<PageMetadata path={path} />))
      .replace("<!--page-content-->", () => content);
    const file = join(outDir, path === "/404" ? "404.html" : `.${path}/index.html`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, html);
  }
}
