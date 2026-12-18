import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { optimizeImage, optimizeExistingImage } from "./worker.js";

const suffix = "42/550e8400-e29b-41d4-a716-446655440000";
const originalKey = `task-image-uploads/${suffix}`;
const finalKey = `task-images/${suffix}`;
const failedKey = `task-image-failures/${suffix}`;
const event = { action: "PutObject", object: { key: originalKey, eTag: "source" } };

function setup({ inputType = "image/png", owner = "42", outputSize = 2, actualType = "image/png" } = {}) {
  const objects = new Map([[originalKey, {
    etag: "source", data: new Uint8Array(8), size: 8,
    httpMetadata: { contentType: inputType }, customMetadata: { "owner-id": owner },
  }]]);
  const bucket = {
    async head(key) { return objects.get(key) ?? null; },
    async get(key) {
      const object = objects.get(key);
      if (!object) return null;
      const response = new Response(object.data);
      return { ...object, body: response.body, arrayBuffer: () => response.arrayBuffer() };
    },
    async put(key, value, options = {}) {
      const prior = objects.get(key);
      if ((options.onlyIf?.etagDoesNotMatch === "*" && prior) ||
          (options.onlyIf?.etagMatches && prior?.etag !== options.onlyIf.etagMatches)) return null;
      const data = new Uint8Array(await new Response(value).arrayBuffer());
      const object = { ...options, etag: `new-${key}`, size: data.byteLength, data };
      objects.set(key, object);
      return object;
    },
    async delete(key) { objects.delete(key); },
  };
  let transformations = 0;
  const env = {
    TASK_IMAGES: bucket, TASK_IMAGE_MAX_BYTES: 10,
    IMAGES: {
      async info(stream) { await stream.cancel(); return { format: actualType }; },
      input(stream) {
        transformations++;
        return { transform(options) {
          assert.deepEqual(options, { width: 2048, height: 2048, fit: "scale-down" });
          return { async output(options) {
            await stream.cancel();
            assert.deepEqual(options, { format: "image/webp", quality: 80, anim: true });
            return { response: () => new Response(new Uint8Array(outputSize)) };
          } };
        } };
      },
    },
  };
  return { env, objects, transformations: () => transformations };
}

test("publishes optimized bytes with the owner and removes original bytes, idempotently", async () => {
  const { env, objects, transformations } = setup();
  await optimizeImage(event, env);
  assert.equal(objects.get(finalKey).size, 2);
  assert.equal(objects.get(finalKey).httpMetadata.contentType, "image/webp");
  assert.equal(objects.get(finalKey).customMetadata["owner-id"], "42");
  assert.equal(objects.get(originalKey).size, 0);
  assert.equal(objects.get(originalKey).customMetadata.processed, "1");
  await optimizeImage(event, env);
  await optimizeImage({ action: "PutObject", object: { key: originalKey, eTag: objects.get(originalKey).etag } }, env);
  assert.equal(transformations(), 1);
  assert.equal(objects.has(failedKey), false);
});

test("does not increase the byte length of an already efficient image", async () => {
  const { env, objects } = setup({ outputSize: 9 });
  await optimizeImage(event, env);
  assert.equal(objects.get(finalKey).size, 8);
  assert.equal(objects.get(finalKey).httpMetadata.contentType, "image/png");
});

test("rejects mismatched owner and MIME type and ignores unexpected event types", async () => {
  for (const options of [{ owner: "43" }, { inputType: "image/svg+xml" }, { actualType: "image/svg+xml" }]) {
    const { env, objects, transformations } = setup(options);
    await optimizeImage({ ...event, action: "DeleteObject" }, env);
    assert.equal(objects.has(failedKey), false);
    await optimizeImage(event, env);
    assert.equal(objects.has(finalKey), false);
    assert.equal(objects.has(failedKey), true);
    assert.equal(transformations(), 0);
  }
});

test("an unsigned CDN request cannot access the private R2 object", async () => {
  const { env } = setup();
  await optimizeImage(event, env);
  env.TASK_IMAGE_CDN_SECRET = "ab".repeat(32);
  const result = await worker.fetch(new Request(`https://cdn.example.test/task-image-cdn/${finalKey}`), env, {});
  assert.equal(result.status, 404);
});

const sourceETag = "aa".repeat(16);
const runId = "9a50692a-6658-4f52-b1f3-577a59cd700e";
const backfillEvent = { action: "OptimizeExisting", runId, object: { key: finalKey, eTag: sourceETag, size: 8 } };
const backupKey = `${originalKey}/backfill-backup/${sourceETag}`;
const resultKey = `${originalKey}/backfill-result/${runId}`;

function setupBackfill(options) {
  const fixture = setup(options);
  const source = fixture.objects.get(originalKey);
  source.etag = sourceETag;
  source.customMetadata.other = "preserved";
  source.httpMetadata.contentDisposition = "inline";
  source.storageClass = "Standard";
  fixture.objects.set(finalKey, source);
  fixture.objects.delete(originalKey);
  return fixture;
}

test("backfill preserves ID and metadata, saves previous bytes temporarily, and handles duplicate messages", async () => {
  const { env, objects, transformations } = setupBackfill({});
  await optimizeExistingImage(backfillEvent, env);
  const image = objects.get(finalKey);
  const backup = objects.get(backupKey);
  assert.equal(image.size, 2);
  assert.equal(image.httpMetadata.contentType, "image/webp");
  assert.equal(image.httpMetadata.contentDisposition, "inline");
  assert.equal(image.customMetadata["owner-id"], "42");
  assert.equal(image.customMetadata.other, "preserved");
  assert.equal(image.storageClass, "Standard");
  assert.equal(backup.size, 8);
  assert.equal(backup.httpMetadata.contentType, "image/png");
  assert.equal(objects.get(resultKey).customMetadata.status, "optimized");
  await optimizeExistingImage(backfillEvent, env);
  assert.equal(transformations(), 1);
  objects.delete(resultKey); // Simulate a retry after publish but before result recording.
  await optimizeExistingImage(backfillEvent, env);
  assert.equal(objects.get(resultKey).customMetadata.status, "optimized");
  assert.equal(transformations(), 1);
});

test("backfill leaves equal or larger transformed images untouched", async () => {
  for (const outputSize of [8, 9]) {
    const { env, objects } = setupBackfill({ outputSize });
    await optimizeExistingImage(backfillEvent, env);
    assert.equal(objects.get(finalKey).etag, sourceETag);
    assert.equal(objects.get(finalKey).size, 8);
    assert.equal(objects.has(backupKey), false);
    assert.equal(objects.get(resultKey).customMetadata.status, "already-small");
  }
});

test("backfill rejects stale source versions without transforming or replacing them", async () => {
  const { env, objects, transformations } = setupBackfill({});
  objects.get(finalKey).etag = "bb".repeat(16);
  await optimizeExistingImage(backfillEvent, env);
  assert.equal(objects.get(finalKey).etag, "bb".repeat(16));
  assert.equal(objects.get(resultKey).customMetadata.status, "changed");
  assert.equal(transformations(), 0);
});

test("backfill does not recreate an image deleted while the original is being processed", async () => {
  const { env, objects } = setupBackfill({});
  const originalPut = env.TASK_IMAGES.put;
  env.TASK_IMAGES.put = async (key, value, options) => {
    if (key === finalKey) objects.delete(finalKey);
    return originalPut(key, value, options);
  };
  await optimizeExistingImage(backfillEvent, env);
  assert.equal(objects.has(finalKey), false);
  assert.equal(objects.has(backupKey), false);
  assert.equal(objects.get(resultKey).customMetadata.status, "deleted");
});

test("backfill rejects an image whose owner or actual format does not match", async () => {
  for (const options of [{ owner: "43" }, { actualType: "image/svg+xml" }]) {
    const { env, objects } = setupBackfill(options);
    await optimizeExistingImage(backfillEvent, env);
    assert.equal(objects.get(finalKey).etag, sourceETag);
    assert.equal(objects.has(backupKey), false);
    assert.equal(objects.get(resultKey).customMetadata.status, "invalid");
  }
});
