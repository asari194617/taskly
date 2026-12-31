import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import App from "@/App";
import { readBrowserLanguage } from "@/lib/browser-language";
import type { Lang } from "@/lib/i18n";
import { pageMetadata, routes } from "@/routes";

// Hide the Japanese markup while the rest of the HTML is still streaming.
// The inline scripts run before the deferred client bundle.
const homeInitialization = `
    <style>html[data-home-english-pending] #app { display: none; }</style>
    <script>
      if ((${readBrowserLanguage.toString()})(navigator) === "en") {
        document.documentElement.lang = "en";
        document.documentElement.setAttribute("data-home-english-pending", "");
      }
    </script>`;

function homeTemplate(content: string) {
  return `
    <template id="home-english">${content}</template>
    <script>
      (() => {
        const root = document.documentElement;
        const template = document.getElementById("home-english");
        if (root.hasAttribute("data-home-english-pending")) {
          const app = document.getElementById("app");
          app.replaceChildren(template.content);
          app.dataset.initialLanguage = "en";
          root.removeAttribute("data-home-english-pending");
        }
        template.remove();
      })();
    </script>`;
}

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
    const renderPage = (initialLanguage: Lang) => renderToString(
      <StaticRouter location={path}>
        <App initial={{ path, component: Page }} initialLanguage={initialLanguage} />
      </StaticRouter>,
    );
    const html = template
      .replace(
        '<html lang="ja">',
        `<html lang="${route.language ?? "ja"}"${route.workspace ? ' class="workspace-page"' : ""}>`,
      )
      .replace('<div id="app"', `<div id="app" data-page="${path}"`)
      .replace("<!--page-initialization-->", () => path === "/home" ? homeInitialization : "")
      .replace("<!--page-metadata-->", () => renderToStaticMarkup(<PageMetadata path={path} />))
      .replace("<!--page-content-->", () => renderPage("ja"))
      .replace("<!--page-templates-->", () => path === "/home" ? homeTemplate(renderPage("en")) : "");
    const file = join(outDir, path === "/404" ? "404.html" : `.${path}/index.html`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, html);
  }
}
