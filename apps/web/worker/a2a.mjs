import { guides } from "./public-guides.mjs";

const origin = "https://taskly.iy0306.com";
const protocolVersion = "1.0";
const maxRequestBytes = 8192;
const publicGuides = [
  ...guides.map(({ path, title, text, terms }) => ({ url: origin + path, title, text, terms })),
  {
    url: "https://learn.taskly.iy0306.com/login",
    title: "Taskly Learn",
    text: "科学技術英語と制御工学の演習、学習記録、復習を利用できます。Taskly アカウントでログインしてください。",
    terms: "courses study practice english control engineering 学習 授業 復習",
  },
  {
    url: "https://policies.taskly.iy0306.com/",
    title: "Taskly の規約とポリシー",
    text: "利用規約、プライバシーポリシー、セキュリティポリシー、継続性声明の最新版と版履歴を確認できます。",
    terms: "policies terms privacy security policy",
  },
  {
    url: "https://nnct-corp-guidance-2026.taskly.iy0306.com/",
    title: "長岡高専 企業ガイダンス",
    text: "企業ガイダンスの案内と参加企業のプレビューを確認できます。指定ブースや個人の進捗を見るには Taskly アカウントでログインしてください。",
    terms: "companies company venue guidance event 就職 会場 企業 見学",
  },
  {
    url: "https://taskly.iy0306.com/login",
    title: "Taskly 認証",
    text: "Taskly アカウントで利用するサービスからログインを開始できます。",
    terms: "auth authentication login sign in passkey OAuth 認証 ログイン",
  },
];

const card = {
  name: "Taskly Public Guide",
  description: "Find public guidance for Taskly, Learn, company guidance, authentication, and policies.",
  version: "1.0.0",
  supportedInterfaces: [{ url: `${origin}/a2a`, protocolBinding: "JSONRPC", protocolVersion }],
  capabilities: { streaming: false, pushNotifications: false },
  defaultInputModes: ["text/plain"],
  defaultOutputModes: ["text/plain"],
  skills: [
    {
      id: "find-public-taskly-guide",
      name: "Find a public Taskly guide",
      description: "Find published course descriptions, integration guides, and policy links.",
      tags: ["taskly", "public-guides", "documentation"],
      examples: ["How do I connect to Taskly MCP?", "Taskly Learn の演習科目を教えて"],
    },
  ],
};

export function agentCard(request) {
  return new Response(request.method === "HEAD" ? null : JSON.stringify(card), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function result(id, payload) {
  return Response.json(
    { jsonrpc: "2.0", id, ...payload },
    { headers: { "Cache-Control": "no-store", "A2A-Version": protocolVersion } },
  );
}

function failure(id, code, message) {
  return result(id, { error: { code, message } });
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > maxRequestBytes) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function answer(message) {
  const query = message.normalize("NFKC").toLowerCase();
  const matching = publicGuides
    .map((guide) => {
      const keywords = [guide.title, ...guide.terms.split(" ")];
      const score = keywords.filter((word) => query.includes(word.toLowerCase())).length;
      return { guide, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  return matching.length
    ? matching.map(({ guide }) => `${guide.title}\n${guide.text}\n${guide.url}`).join("\n\n")
    : `Taskly の公開ガイドで関連情報を探せます。\n${origin}/guide/`;
}

export async function agentMessage(request) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  const peerOrigin = request.headers.get("Origin");
  if (peerOrigin && peerOrigin !== origin) return new Response(null, { status: 403 });
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") ?? "")) {
    return new Response(null, { status: 415 });
  }
  let envelope;
  try {
    const body = await readBody(request);
    if (body === null) return new Response(null, { status: 413 });
    envelope = JSON.parse(body);
  } catch {
    return failure(null, -32700, "Parse error");
  }
  const id = typeof envelope?.id === "string" || Number.isSafeInteger(envelope?.id) ? envelope.id : null;
  if (envelope?.jsonrpc !== "2.0" || id === null || typeof envelope.method !== "string") {
    return failure(null, -32600, "Invalid Request");
  }
  const version =
    request.headers.get("A2A-Version") || new URL(request.url).searchParams.get("A2A-Version");
  if (version !== protocolVersion) return failure(id, -32009, "Supported A2A version is 1.0");
  if (envelope.method === "GetTask" || envelope.method === "CancelTask") {
    return failure(id, -32001, "Task not found");
  }
  if (envelope.method === "ListTasks") {
    return result(id, { result: { tasks: [], nextPageToken: "", totalSize: 0, pageSize: 50 } });
  }
  if (envelope.method !== "SendMessage") return failure(id, -32601, "Method not found");

  const message = envelope.params?.message;
  if (message?.role !== "ROLE_USER" || !message.messageId || !Array.isArray(message.parts) || !message.parts.length) {
    return failure(id, -32602, "A user message with an ID and at least one part is required");
  }
  if (message.taskId) return failure(id, -32001, "Task not found");
  if (message.parts.some((part) => typeof part?.text !== "string" || part.url || part.raw || part.data)) {
    return failure(id, -32005, "Only plain text messages are supported");
  }
  return result(id, {
    result: {
      message: {
        messageId: crypto.randomUUID(),
        role: "ROLE_AGENT",
        parts: [{ text: answer(message.parts.map(({ text }) => text).join(" ")) }],
      },
    },
  });
}
