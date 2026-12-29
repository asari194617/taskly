import { authDiscovery, registeredAgentMessage } from "./agent-auth.mjs";
import { agentCard, agentMessage } from "./a2a.mjs";
import { guides } from "./public-guides.mjs";

const searchPath = "/.well-known/search";
const searchDescription = "Search public Taskly guides and integration documentation by keyword.";
const markdownHeaders = {
  "Content-Type": "text/markdown; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};
const discoveryLinks = [
  '</.well-known/api-catalog>; rel="api-catalog"',
  '</.well-known/ai-catalog.json>; rel="ai-catalog"',
  '</guide/mcp/>; rel="service-doc"',
].join(", ");

function wantsMarkdown(accept) {
  return (accept ?? "").split(",").some((range) => {
    const [type, ...parameters] = range.toLowerCase().split(";");
    if (type.trim() !== "text/markdown") return false;
    const quality = parameters.find((parameter) => parameter.trim().startsWith("q="));
    return quality === undefined || Number(quality.trim().slice(2)) > 0;
  });
}

function markdownPage(guide, origin) {
  const links = guide.links.map(([label, path]) => `- [${label}](${new URL(path, origin)})`);
  return [
    "---",
    "agent:",
    `  endpoint: "${origin}${searchPath}?q={query}"`,
    "  method: GET",
    `  instructions: "${searchDescription}"`,
    `  documentation: "${origin}/guide/"`,
    "---",
    "",
    `# ${guide.title}`,
    "",
    guide.text,
    "",
    ...links,
    "",
  ].join("\n");
}

function search(query, origin) {
  const words = query.normalize("NFKC").toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = guides.filter((guide) => {
    const haystack = `${guide.title} ${guide.text} ${guide.terms}`.normalize("NFKC").toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
  const results = matches.map(
    (guide) => `- [${guide.title}](${new URL(guide.path, origin)}): ${guide.text}`,
  );
  return ["# Search results", "", ...(results.length ? results : ["No matching public guides."]), ""].join("\n");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/a2a/registered") return registeredAgentMessage(request);
    if (url.pathname === "/auth.md" || url.pathname === "/.well-known/oauth-protected-resource") {
      return authDiscovery(request, url.pathname);
    }
    if (url.pathname === "/a2a") return agentMessage(request);
    if (url.pathname === "/.well-known/agent-card.json" && ["GET", "HEAD"].includes(request.method)) {
      return agentCard(request);
    }
    if (!["GET", "HEAD"].includes(request.method)) return env.ASSETS.fetch(request);
    const sendBody = request.method === "GET";
    if (url.pathname === searchPath) {
      const query = url.searchParams.get("q") ?? "";
      const headers = { ...markdownHeaders, "Accept-Query": "q" };
      if (query.length > 200) return new Response(null, { status: 400, headers });
      return new Response(sendBody ? search(query, url.origin) : null, { headers });
    }

    const guide = guides.find(({ path }) => path === url.pathname);
    if (!guide) return env.ASSETS.fetch(request);

    const headers = { ...markdownHeaders, Vary: "Accept", Link: discoveryLinks };
    if (wantsMarkdown(request.headers.get("Accept"))) {
      return new Response(sendBody ? markdownPage(guide, url.origin) : null, { headers });
    }
    const asset = await env.ASSETS.fetch(request);
    const assetHeaders = new Headers(asset.headers);
    assetHeaders.append("Vary", "Accept");
    assetHeaders.append("Link", discoveryLinks);
    return new Response(asset.body, { status: asset.status, headers: assetHeaders });
  },
};
