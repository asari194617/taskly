import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig(({ mode }) => {
  const local = mode === "local";
  const queue = local ? "taskly-image-optimization-local" : "taskly-image-optimization";
  return {
    worker: {
      name: local ? "taskly-image-worker-local" : "taskly-image-worker",
      entrypoint: "./worker.js",
      compatibilityDate: "2026-11-26",
      workersDev: false,
      previewUrls: false,
      observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
      env: {
        TASK_IMAGES: bindings.r2({
          name: local ? "taskly-task-images-local" : "taskly-task-images",
          dev: local ? {
            experimentalS3Credentials: {
              accessKeyId: "taskly-local-access-key",
              secretAccessKey: "taskly-local-secret-key",
            },
          } : undefined,
        }),
        IMAGES: bindings.images(),
        TASK_IMAGE_MAX_BYTES: bindings.json(10485760),
        LOCAL_EVENTS: bindings.json(local),
        LOCAL_QUEUE: local ? bindings.queue({ name: queue }) : undefined,
        TASK_IMAGE_CDN_SECRET: local ? bindings.text("taskly-local-image-cdn-secret-only") : bindings.secret(),
      },
      triggers: [
        triggers.queue({ name: queue, maxBatchSize: 1, maxBatchTimeout: 1, maxRetries: 3,
          deadLetterQueue: local ? undefined : "taskly-image-optimization-dlq" }),
        ...(!local ? [triggers.fetch({ pattern: "cdn.taskly.iy0306.com/task-image-cdn/*", zone: "iy0306.com" })] : []),
      ],
    },
  };
});
