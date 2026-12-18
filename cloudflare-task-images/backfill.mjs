import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

const flags = process.argv.slice(2);
if (flags.some((flag) => flag !== "--apply" && flag !== "--local")) {
  throw new Error("Usage: npm run backfill -- [--apply] [--local]");
}
const local = flags.includes("--local");
const apply = flags.includes("--apply");
if (!local && !process.env.CLOUDFLARE_ACCOUNT_ID) {
  throw new Error("Set CLOUDFLARE_ACCOUNT_ID to the Taskly account before running a production backfill.");
}
const bucket = local ? "taskly-task-images-local" : "taskly-task-images";
const cliMode = local ? ["--local", "--mode", "local"] : [];
const prefix = "task-images/";
const stagingPrefix = "task-image-uploads/";
const imageID = /^task-images\/[1-9][0-9]*\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function cf(args) {
  const result = execFileSync("cf", [...args, ...cliMode, "--quiet"], {
    encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  return result.trim() ? JSON.parse(result) : null;
}

async function listObjects(objectPrefix) {
  if (local) {
    // The local CLI list response omits custom and HTTP metadata. The
    // loopback Worker can list both using the same R2 binding as processing.
    const objects = [];
    let cursor;
    do {
      const url = new URL("http://127.0.0.1:8788/__local/task-image-backfill");
      url.searchParams.set("prefix", objectPrefix);
      if (cursor) url.searchParams.set("cursor", cursor);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Local R2 list failed: ${response.status}`);
      const page = await response.json();
      objects.push(...page.objects);
      if (page.cursor && page.cursor === cursor) throw new Error("Local R2 pagination did not advance");
      cursor = page.cursor;
    } while (cursor);
    return objects;
  }
  const objects = [];
  let after;
  while (true) {
    const page = cf(["r2", "objects", "list", "--bucket-name", bucket, "--prefix", objectPrefix,
      "--per-page", "1000", ...(after ? ["--start-after", after] : [])]);
    if (!Array.isArray(page)) throw new Error("Unexpected R2 list response");
    if (!page.length) return objects;
    const lastKey = page.at(-1).key;
    if (lastKey === after) throw new Error("R2 pagination did not advance");
    objects.push(...page);
    after = lastKey;
  }
}

function planBackfill(objects) {
  const candidates = [];
  let optimized = 0;
  let invalid = 0;
  for (const object of objects) {
    const metadata = object.custom_metadata ?? {};
    if (metadata.optimized === "1") {
      optimized++;
      continue;
    }
    const etag = object.etag?.replace(/^"|"$/g, "");
    if (!imageID.test(object.key) || !/^[0-9a-f]{32}(?:-[0-9]+)?$/.test(etag ?? "") ||
        !Number.isSafeInteger(object.size) || object.size <= 0 || object.size > 20_000_000 ||
        metadata["owner-id"] !== object.key.split("/")[1] ||
        !imageTypes.has(object.http_metadata?.contentType ?? object.http_metadata?.content_type)) {
      invalid++;
      continue;
    }
    candidates.push({ key: object.key, eTag: etag, size: object.size });
  }
  return { candidates, optimized, invalid };
}

async function enqueue(events) {
  const queue = local ? null : cf(["queues", "list"]).find((item) => item.queue_name === "taskly-image-optimization");
  if (!local && !queue?.queue_id) throw new Error("The existing image queue was not found");
  const dir = mkdtempSync(join(tmpdir(), "taskly-image-backfill-"));
  try {
    // Batches are deliberately small to avoid monopolizing the upload queue.
    for (let i = 0; i < events.length; i += 25) {
      const batch = events.slice(i, i + 25);
      if (local) {
        const response = await fetch("http://127.0.0.1:8788/__local/task-image-backfill", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch),
        });
        if (!response.ok) throw new Error(`Local queue rejected batch: ${response.status}`);
      } else {
        const file = join(dir, "messages.json");
        writeFileSync(file, JSON.stringify(batch.map((body) => ({ body, content_type: "json" }))), { mode: 0o600 });
        cf(["queues", "messages", "bulk-push", "--queue-id", queue.queue_id, "--messages", `@${file}`]);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const objects = await listObjects(prefix);
const { candidates, optimized, invalid } = planBackfill(objects);
const bytes = objects.reduce((sum, object) => sum + object.size, 0);
console.log(JSON.stringify({ bucket, total: objects.length, totalBytes: bytes, alreadyOptimized: optimized, candidates: candidates.length, invalid, apply }));
if (invalid) process.exitCode = 1;
if (apply && candidates.length) {
  const runId = randomUUID();
  const resultSuffix = `/backfill-result/${runId}`;
  const events = candidates.map((object) => ({ action: "OptimizeExisting", runId, object }));
  const pending = new Set(candidates.map((object) => stagingPrefix + object.key.slice(prefix.length) + resultSuffix));
  await enqueue(events);
  console.log(`Enqueued ${events.length} images (run ${runId}).`);
  const results = {};
  let beforeBytes = 0;
  let afterBytes = 0;
  const deadline = Date.now() + 600_000;
  while (pending.size && Date.now() < deadline) {
    for (const marker of await listObjects(stagingPrefix)) {
      if (!pending.has(marker.key)) continue;
      const metadata = marker.custom_metadata ?? {};
      const status = metadata.status;
      if (!status) continue;
      pending.delete(marker.key);
      results[status] = (results[status] ?? 0) + 1;
      if (status === "optimized") {
        beforeBytes += Number(metadata["before-bytes"]);
        afterBytes += Number(metadata["after-bytes"]);
      }
    }
    if (pending.size) await setTimeout(5000);
  }
  console.log(JSON.stringify({ results, pending: pending.size, beforeBytes, afterBytes, savedBytes: beforeBytes - afterBytes }));
  if (pending.size || Object.keys(results).some((status) => !["optimized", "already-small", "already-optimized"].includes(status))) process.exitCode = 1;
}
