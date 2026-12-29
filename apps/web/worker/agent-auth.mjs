import { agentMessage } from "./a2a.mjs";

const issuer = "https://taskly-auth-api.iy0306.com";
const resource = "https://taskly.iy0306.com";
const scope = "taskly:agent:guides";
const metadataPath = "/.well-known/oauth-protected-resource";
const allowedToken = /^tlyagt_[A-Za-z0-9_-]{43}$/;

function authError(status) {
  const headers = { "Cache-Control": "no-store" };
  if (status === 401) {
    headers["WWW-Authenticate"] = `Bearer resource_metadata="${resource}${metadataPath}", scope="${scope}"`;
  }
  return new Response(null, { status, headers });
}

async function readMetadata() {
  return fetch(issuer + "/agent/resource-metadata", {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
}

export async function authDiscovery(request, path) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  try {
    const source = path === "/auth.md"
      ? await fetch(issuer + path, { redirect: "error", signal: AbortSignal.timeout(3000) })
      : await readMetadata();
    if (!source.ok) return authError(source.status === 404 ? 404 : 503);
    const headers = {
      "Cache-Control": "no-store",
      "Content-Type": path === "/auth.md" ? "text/markdown; charset=utf-8" : "application/json",
      "X-Robots-Tag": "noindex, nofollow",
    };
    if (path === "/auth.md") {
      if (!source.headers.get("Content-Type")?.startsWith("text/markdown")) return authError(503);
      return new Response(request.method === "HEAD" ? null : source.body, { headers });
    }
    const metadata = await source.json();
    const servers = metadata?.authorization_servers;
    if (metadata?.resource !== resource || !Array.isArray(servers) || servers.length !== 1 || servers[0] !== issuer) {
      return authError(503);
    }
    return new Response(request.method === "HEAD" ? null : JSON.stringify(metadata), { headers });
  } catch {
    return authError(503);
  }
}

export async function registeredAgentMessage(request) {
  if (request.method !== "POST") return agentMessage(request);
  const peerOrigin = request.headers.get("Origin");
  if (peerOrigin && peerOrigin !== resource) return authError(403);
  const authorization = request.headers.get("Authorization") ?? "";
  const match = /^Bearer (\S+)$/i.exec(authorization);
  if (!match || !allowedToken.test(match[1])) return authError(401);
  try {
    const status = await fetch(issuer + "/agent/introspect", {
      method: "POST",
      headers: { Authorization: authorization },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!status.ok) return authError(503);
    const claims = await status.json();
    if (claims.active !== true || claims.scope !== scope || claims.aud !== resource) return authError(401);
  } catch {
    return authError(503);
  }
  return agentMessage(request);
}
