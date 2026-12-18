import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { optimizeImage } from "./worker.js";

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
