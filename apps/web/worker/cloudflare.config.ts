import { bindings, defineConfig } from "cf/config";

const preview = process.env.TASKLY_WEB_PREVIEW === "1";

export default defineConfig({
  worker: {
    name: preview ? "taskly-web-preview" : "taskly-web",
    entrypoint: "./index.mjs",
    compatibilityDate: "2026-12-27",
    workersDev: preview,
    previewUrls: false,
    assets: {
      htmlHandling: "force-trailing-slash",
      notFoundHandling: "404-page",
      runWorkerFirst: ["/", "/guide/", "/guide/calendar/", "/guide/mcp/", "/.well-known/search", "/a2a", "/a2a/registered", "/.well-known/agent-card.json", "/auth.md", "/.well-known/oauth-protected-resource"],
    },
    env: { ASSETS: bindings.assets() },
    domains: preview ? [] : ["taskly.iy0306.com"],
  },
});
