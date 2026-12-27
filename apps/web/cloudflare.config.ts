import { defineConfig, triggers } from "cf/config";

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
    triggers: preview ? [] : [triggers.fetch({ pattern: "taskly.iy0306.com/*", zone: "iy0306.com" })],
  },
});
