import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./index.mjs";

const origin = "https://taskly.iy0306.com";
const request = (path, headers, method) => new Request(origin + path, { headers, method });

test("public guides negotiate Markdown and retain discovery headers for HTML", async () => {
  const assets = { fetch: async () => new Response("<h1>Taskly</h1>") };
  const html = await worker.fetch(request("/", { Accept: "text/html,text/markdown;q=0" }), {
    ASSETS: assets,
  });
  assert.match(html.headers.get("Link"), /rel="api-catalog"/);
  assert.match(html.headers.get("Vary"), /Accept/i);
  assert.match(await html.text(), /<h1>Taskly<\/h1>/);

  const markdown = await worker.fetch(request("/guide/mcp/", { Accept: "text/markdown" }), {});
  assert.match(markdown.headers.get("Content-Type"), /^text\/markdown/);
  assert.match(markdown.headers.get("X-Robots-Tag"), /noindex/);
  assert.match(await markdown.text(), /https:\/\/mcp\.taskly\.iy0306\.com\/mcp/);
});

test("only public paths receive Markdown and search results", async () => {
  const assets = { fetch: async () => new Response(null, { status: 403 }) };
  const protectedPage = await worker.fetch(request("/settings/", { Accept: "text/markdown" }), {
    ASSETS: assets,
  });
  assert.equal(protectedPage.status, 403);

  const search = await worker.fetch(request("/.well-known/search?q=%E6%99%82%E9%96%93%E5%89%B2"), {});
  assert.match(await search.text(), /# Search results[\s\S]+カレンダー連携/);
  const head = await worker.fetch(request("/.well-known/search", undefined, "HEAD"), {});
  assert.equal(await head.text(), "");
});

test("A2A advertises a real endpoint and returns public Learn links", async () => {
  const card = await worker.fetch(request("/.well-known/agent-card.json"), {});
  const { supportedInterfaces } = await card.json();
  assert.deepEqual(supportedInterfaces, [
    { url: `${origin}/a2a`, protocolBinding: "JSONRPC", protocolVersion: "1.0" },
  ]);
  const payload = {
    jsonrpc: "2.0",
    id: 42,
    method: "SendMessage",
    params: { message: { role: "ROLE_USER", messageId: "request-1", parts: [{ text: "Taskly Learn の授業" }] } },
  };
  const rpc = (path, body, version = "1.0") =>
    worker.fetch(
      new Request(origin + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "A2A-Version": version },
        body: JSON.stringify(body),
      }),
      {},
    );
  const response = await (await rpc("/a2a", payload)).json();
  assert.equal(response.id, 42);
  assert.equal(response.result.message.role, "ROLE_AGENT");
  assert.match(response.result.message.parts[0].text, /https:\/\/learn\.taskly\.iy0306\.com\/login/);
  assert.equal((await (await rpc("/a2a", payload, "0.3")).json()).error.code, -32009);

  const unauthorized = await rpc("/a2a/registered", payload);
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get("WWW-Authenticate"), /oauth-protected-resource/);
});
