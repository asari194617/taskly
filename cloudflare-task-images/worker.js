const stagingPrefix = "task-image-uploads/";
const finalPrefix = "task-images/";
const failurePrefix = "task-image-failures/";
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

  // Only buffer validated-size inputs. Inspect the actual image format before
  // allowing the original to be selected as the smaller representation.
  const original = await source.arrayBuffer();
  let info;
  try {
    info = await env.IMAGES.info(new Response(original).body);
  } catch (error) {
    if (error?.code !== 9412) throw error;
    await markFailed(bucket, suffix);
    return;
  }
  if (info.format !== source.httpMetadata.contentType) {
    await markFailed(bucket, suffix);
    return;
  }
  // fit: scale-down preserves aspect ratio and avoids enlarging smaller images.
  // Images decodes the data and re-encodes it as WebP, preserving animation.
  const result = await env.IMAGES.input(new Response(original).body)
    .transform({ width: 2048, height: 2048, fit: "scale-down" })
    .output({ format: "image/webp", quality: 80, anim: true });
  const output = await readImage(result.response(), source.size);
  // An already-compressed PNG, GIF or WebP can be smaller than a new WebP.
  // Store the smaller validated representation to avoid increasing R2 usage.
  const contentType = output ? "image/webp" : info.format;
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
    return serveImage(request, env, ctx);
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      try {
        await optimizeImage(message.body, env);
        message.ack();
      } catch (error) {
        console.error("Task image optimization failed", { messageId: message.id, error: String(error) });
        const suffix = imageSuffix(message.body?.object?.key, stagingPrefix);
        if (suffix && message.attempts >= 4) {
          await markFailed(env.TASK_IMAGES, suffix);
        }
        message.retry();
      }
    }
  },
};
