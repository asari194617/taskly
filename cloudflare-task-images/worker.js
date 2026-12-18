const stagingPrefix = "task-image-uploads/";
const finalPrefix = "task-images/";
const failurePrefix = "task-image-failures/";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const imageID = /^[1-9][0-9]*\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function imageSuffix(key, prefix) {
  if (typeof key !== "string" || !key.startsWith(prefix)) return null;
  const suffix = key.slice(prefix.length);
  return imageID.test(suffix) ? suffix : null;
}

// Remove original bytes while retaining a conditional-PUT guard until the
// upload URL has expired. The R2 lifecycle rule expires these tiny markers.
async function discardOriginal(bucket, key, etag) {
  return bucket.put(key, "", {
    onlyIf: { etagMatches: etag },
    customMetadata: { processed: "1" },
  });
}

async function markFailed(bucket, suffix) {
  await bucket.put(failurePrefix + suffix, "failed");
}

// Cap the buffered output even for unusually complex or animated inputs.
async function readImage(response, limit) {
  if (!response.ok || !response.body) throw new Error("Images returned no output");
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) return null;
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  if (!bytes) throw new Error("Optimized image is empty");
  return new Blob(chunks).arrayBuffer();
}

// Both new and previously stored images use the same decoding and encoding policy.
async function chooseRepresentation(source, env) {
  const original = await source.arrayBuffer();
  let info;
  try {
    info = await env.IMAGES.info(new Response(original).body);
  } catch (error) {
    if (error?.code !== 9412) throw error;
    return null;
  }
  if (info.format !== source.httpMetadata.contentType) return null;
  const result = await env.IMAGES.input(new Response(original).body)
    .transform({ width: 2048, height: 2048, fit: "scale-down" })
    .output({ format: "image/webp", quality: 80, anim: true });
  const output = await readImage(result.response(), source.size);
  return { original, output: output?.byteLength < original.byteLength ? output : null };
}

export async function optimizeImage(event, env) {
  if (event?.action !== "PutObject") return;
  const key = event.object?.key;
  const suffix = imageSuffix(key, stagingPrefix);
  if (!suffix) return;
  const bucket = env.TASK_IMAGES;
  const outputKey = finalPrefix + suffix;
  const source = await bucket.get(key);
  if (!source) return;
  if (source.etag !== event.object.eTag || source.customMetadata?.processed === "1") {
    await source.body.cancel();
    return;
  }
  if (await bucket.head(outputKey)) {
    await source.body.cancel();
    await discardOriginal(bucket, key, source.etag);
    return;
  }
  const owner = suffix.split("/")[0];
  const limit = env.TASK_IMAGE_MAX_BYTES;
  if (source.size <= 0 || source.size > limit || source.customMetadata?.["owner-id"] !== owner ||
      !imageTypes.has(source.httpMetadata?.contentType)) {
    await source.body.cancel();
    await markFailed(bucket, suffix);
    return;
  }

  const representation = await chooseRepresentation(source, env);
  if (!representation) {
    await markFailed(bucket, suffix);
    return;
  }
  const { original, output } = representation;
  const contentType = output ? "image/webp" : source.httpMetadata.contentType;
  const current = await bucket.head(key);
  if (!current || current.etag !== source.etag) return;
  // Queue deliveries may overlap. A replay must never overwrite a published image.
  const published = await bucket.put(outputKey, output ?? original, {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType, cacheControl: "private, no-store" },
    customMetadata: { "owner-id": owner, optimized: "1" },
  });
  const discarded = await discardOriginal(bucket, key, source.etag);
  if (published && !discarded && !(await bucket.head(key))) {
    // Account erasure may have removed the source during optimization.
    await bucket.delete(outputKey);
  }
  await bucket.delete(failurePrefix + suffix);
}

// Backfill runs are submitted only through the authorized Queue API. The
// original ETag is part of the job so a delayed or repeated delivery can
// never recreate a deleted object or overwrite a newer version.
function backfillJob(event) {
  if (event?.action !== "OptimizeExisting" || !uuid.test(event.runId ?? "")) return null;
  const { key, eTag, size } = event.object ?? {};
  const suffix = imageSuffix(key, finalPrefix);
  if (!suffix || typeof eTag !== "string" || !/^[0-9a-f]{32}(?:-[0-9]+)?$/.test(eTag) ||
      !Number.isSafeInteger(size) || size <= 0) return null;
  return { key, eTag, size, suffix, resultKey: `${stagingPrefix}${suffix}/backfill-result/${event.runId}` };
}

async function recordBackfill(bucket, job, status, afterBytes = job.size) {
  // A nested staging object has the existing one-day expiration policy and
  // is ignored by the normal upload-event key validator.
  await bucket.put(job.resultKey, "", {
    onlyIf: { etagDoesNotMatch: "*" },
    customMetadata: { status, "before-bytes": String(job.size), "after-bytes": String(afterBytes) },
  });
}

async function recordCurrentVersion(bucket, job, current) {
  if (!current) return recordBackfill(bucket, job, "deleted", 0);
  if (current.customMetadata?.["backfill-source-etag"] === job.eTag && current.customMetadata?.optimized === "1") {
    return recordBackfill(bucket, job, "optimized", current.size);
  }
  return recordBackfill(bucket, job, "changed", current.size);
}

export async function optimizeExistingImage(event, env) {
  const job = backfillJob(event);
  if (!job) return;
  const bucket = env.TASK_IMAGES;
  if (await bucket.head(job.resultKey)) return;
  const source = await bucket.get(job.key);
  if (!source) return recordCurrentVersion(bucket, job, null);
  if (source.etag !== job.eTag || source.size !== job.size) {
    await source.body.cancel();
    return recordCurrentVersion(bucket, job, source);
  }
  if (source.customMetadata?.optimized === "1") {
    await source.body.cancel();
    return recordBackfill(bucket, job, "already-optimized");
  }
  const owner = job.suffix.split("/")[0];
  // The binding's input limit is 20 MB. Older uploads may have used a
  // different application size limit, so validate against the binding limit.
  if (source.size > 20_000_000 || source.customMetadata?.["owner-id"] !== owner ||
      !imageTypes.has(source.httpMetadata?.contentType)) {
    await source.body.cancel();
    return recordBackfill(bucket, job, "invalid");
  }
  const representation = await chooseRepresentation(source, env);
  if (!representation) return recordBackfill(bucket, job, "invalid");
  const { original, output } = representation;
  if (!output) return recordBackfill(bucket, job, "already-small");

  // Retain the previous bytes for one day under the existing temporary
  // prefix, then conditionally replace the exact object at its original ID.
  const backupKey = `${stagingPrefix}${job.suffix}/backfill-backup/${job.eTag}`;
  const backup = await bucket.put(backupKey, original, {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: source.httpMetadata,
    customMetadata: { ...source.customMetadata, "backfill-source-etag": job.eTag },
    storageClass: source.storageClass,
  }) ?? await bucket.head(backupKey);
  if (backup?.size !== source.size || backup.customMetadata?.["backfill-source-etag"] !== job.eTag) {
    throw new Error("Backfill backup could not be verified");
  }
  const { contentEncoding, ...httpMetadata } = source.httpMetadata;
  const published = await bucket.put(job.key, output, {
    onlyIf: { etagMatches: job.eTag },
    httpMetadata: { ...httpMetadata, contentType: "image/webp", cacheControl: "private, no-store" },
    customMetadata: { ...source.customMetadata, optimized: "1", "backfill-source-etag": job.eTag },
    storageClass: source.storageClass,
  });
  if (published) return recordBackfill(bucket, job, "optimized", published.size);
  const current = await bucket.head(job.key);
  if (!current) await bucket.delete(backupKey);
  return recordCurrentVersion(bucket, job, current);
}

async function validSignature(url, key, secret) {
  if (!secret || secret.length < 32) return false;
  const expires = url.searchParams.get("expires");
  const signature = url.searchParams.get("signature");
  const now = Math.floor(Date.now() / 1000);
  if (!expires || !/^\d+$/.test(expires) || Number(expires) <= now || Number(expires) > now + 900 ||
      !signature || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const encoder = new TextEncoder();
  const hmac = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signatureBytes = Uint8Array.from(signature.match(/.{2}/g), (byte) => Number.parseInt(byte, 16));
  return crypto.subtle.verify("HMAC", hmac, signatureBytes, encoder.encode(`${key}\n${expires}`));
}

async function serveImage(request, env, ctx) {
  const url = new URL(request.url);
  const key = url.pathname.slice("/task-image-cdn/".length);
  if (request.method !== "GET" || !url.pathname.startsWith("/task-image-cdn/") ||
      !imageSuffix(key, finalPrefix) || !(await validSignature(url, key, env.TASK_IMAGE_CDN_SECRET))) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  // Check existence and version before using the edge cache, including after deletion.
  const head = await env.TASK_IMAGES.head(key);
  if (!head || !imageTypes.has(head.httpMetadata?.contentType)) return new Response("Not found", { status: 404 });
  const cacheURL = new URL(url.origin + url.pathname);
  cacheURL.searchParams.set("etag", head.etag);
  const cacheKey = new Request(cacheURL.toString());
  const cached = await caches.default.match(cacheKey);
  let response = cached;
  if (!response) {
    const object = await env.TASK_IMAGES.get(key, { onlyIf: { etagMatches: head.etag } });
    if (!object?.body) return new Response("Not found", { status: 404 });
    response = new Response(object.body, { headers: {
      "Content-Type": head.httpMetadata.contentType,
      "Cache-Control": "public, max-age=300",
    } });
    ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  return new Response(response.body, { headers });
}

export default {
  async fetch(request, env, ctx) {
    // Local S3 emulation has no notification service. Feed the same event
    // shape into the locally emulated queue after an authenticated status check.
    if (env.LOCAL_EVENTS && request.method === "POST" && new URL(request.url).pathname === "/__local/task-image-event") {
      const key = await request.text();
      if (!imageSuffix(key, stagingPrefix)) return new Response(null, { status: 400 });
      const object = await env.TASK_IMAGES.head(key);
      if (object) await env.LOCAL_QUEUE.send({ action: "PutObject", object: { key, eTag: object.etag } });
      return new Response(null, { status: 202 });
    }
    const url = new URL(request.url);
    if (env.LOCAL_EVENTS && url.pathname === "/__local/task-image-backfill") {
      if (request.method === "GET") {
        const prefix = url.searchParams.get("prefix");
        if (prefix !== finalPrefix && prefix !== stagingPrefix) return new Response(null, { status: 400 });
        const result = await env.TASK_IMAGES.list({
          prefix, cursor: url.searchParams.get("cursor") ?? undefined, include: ["httpMetadata", "customMetadata"],
        });
        return Response.json({
          objects: result.objects.map((object) => ({
            key: object.key, etag: object.etag, size: object.size,
            http_metadata: object.httpMetadata, custom_metadata: object.customMetadata,
          })),
          cursor: result.truncated ? result.cursor : null,
        });
      }
      if (request.method === "POST") {
        const batch = await request.json();
        if (!Array.isArray(batch) || !batch.length || batch.length > 25 || batch.some((event) => !backfillJob(event))) {
          return new Response(null, { status: 400 });
        }
        await env.LOCAL_QUEUE.sendBatch(batch.map((body) => ({ body })));
        return new Response(null, { status: 202 });
      }
    }
    return serveImage(request, env, ctx);
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      try {
        if (message.body?.action === "OptimizeExisting") {
          await optimizeExistingImage(message.body, env);
        } else {
          await optimizeImage(message.body, env);
        }
        message.ack();
      } catch (error) {
        console.error("Task image optimization failed", { messageId: message.id, error: String(error) });
        const suffix = imageSuffix(message.body?.object?.key, stagingPrefix);
        if (message.attempts >= 4) {
          const job = backfillJob(message.body);
          if (job) {
            // A previous attempt might have written the image before a
            // transient error recording the result. Report its true state.
            const current = await env.TASK_IMAGES.head(job.key);
            if (current?.etag === job.eTag) {
              await recordBackfill(env.TASK_IMAGES, job, "failed");
            } else {
              await recordCurrentVersion(env.TASK_IMAGES, job, current);
            }
          } else if (suffix) {
            await markFailed(env.TASK_IMAGES, suffix);
          }
        }
        message.retry();
      }
    }
  },
};
