import { defineConfig } from "cf/config";

const preview = process.env.TASKLY_WEB_PREVIEW === "1";

export default defineConfig({
  worker: {
    name: preview ? "taskly-web-preview" : "taskly-web",
    compatibilityDate: "2026-12-27",
    workersDev: preview,
    previewUrls: false,
    assets: {
      htmlHandling: "force-trailing-slash",
      notFoundHandling: "404-page",
    },
    domains: preview ? [] : ["taskly.iy0306.com"],
  },
});
