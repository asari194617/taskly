import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import process from "node:process";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const host = "127.0.0.1";

async function reservePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function unary(client, method, request) {
  return new Promise((resolve, reject) => {
    client[method](request, (error, response) => {
      if (error) reject(error);
      else resolve(response);
    });
  });
}

function assertResponse(method, response) {
  for (const field of ["subject", "html", "text"]) {
    if (typeof response?.[field] !== "string" || response[field].length === 0) {
      throw new Error(`${method} returned an empty ${field}`);
    }
  }
}

function verifyClients(address, [command, ...args]) {
  return new Promise((resolve, reject) => {
    const checks = spawn(command, args, {
      env: { ...process.env, EMAIL_COMPOSE_CONTRACT_ADDR: address },
      stdio: "inherit",
    });
    checks.once("error", reject);
    checks.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`email-compose client tests failed: ${signal ?? code}`));
    });
  });
}

const port = await reservePort();
const address = `${host}:${port}`;
const child = spawn(process.execPath, ["dist/index.js"], {
  env: {
    ...process.env,
    DD_TRACE_ENABLED: "false",
    EMAIL_COMPOSE_GRPC_HOST: host,
    EMAIL_COMPOSE_GRPC_PORT: String(port),
    NODE_ENV: "production",
    SENTRY_DSN: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let output = "";
child.stdout.on("data", (chunk) => {
  output += chunk;
});
child.stderr.on("data", (chunk) => {
  output += chunk;
});

try {
  const packageDefinition = protoLoader.loadSync("dist/proto/email.proto", {
    keepCase: true,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const proto = grpc.loadPackageDefinition(packageDefinition).emailcompose;
  const client = new proto.EmailComposer(
    address,
    grpc.credentials.createInsecure(),
  );

  await new Promise((resolve, reject) => {
    client.waitForReady(Date.now() + 15_000, (error) => {
      if (error) reject(new Error(`server did not become ready: ${error.message}`));
      else resolve();
    });
  });

  const cases = [
    [
      "composeLoginCode",
      { locale: "ja", email: "smoke@example.test", code: "123456" },
    ],
    [
      "composeLoginCode",
      { locale: "en", email: "smoke@example.test", code: "654321", expiry_minutes: 10 },
      "10 minutes",
    ],
    [
      "composeSecurityCode",
      { locale: "ja", email: "smoke@example.test", code: "123456", expiry_minutes: 10 },
      "認証設定の変更",
    ],
    [
      "composeEmailVerificationCode",
      { locale: "en", email: "smoke@example.test", code: "123456", expiry_minutes: 10 },
      "verify your email address",
    ],
    [
      "composeTaskDigest",
      {
        locale: "ja",
        items: [
          {
            when_label: "今日",
            subject: "数学",
            title: "演習問題",
            body: "問題集を解く",
            meta: "今日まで",
            badges: [{ label: "宿題", variant: "blue" }],
            completed: true,
          },
          {
            when_label: "今日",
            subject: "英語",
            title: "未完了の課題",
            body: "従来どおり表示する",
          },
          { when_label: "明日", subject: "国語", title: "作文" },
        ],
      },
    ],
    [
      "composeTaskDigest",
      {
        locale: "en",
        items: [
          { when_label: "Today", subject: "Math", title: "Exercises", completed: true },
          { when_label: "Today", subject: "English", title: "Reading" },
          { when_label: "", subject: "History", title: "Essay" },
        ],
      },
    ],
    [
      "composeModerationAlert",
      {
        locale: "ja",
        total_flagged: 1,
        auto_hidden: 0,
        review_url: "https://example.test/review",
        highlights: [
          { id: "1", title: "確認対象", category: "text", severity: "low" },
        ],
      },
    ],
    [
      "composeDayShift",
      { locale: "ja", members: ["テスト担当"], events: ["朝会"] },
    ],
    [
      "composeDayShiftSkip",
      {
        locale: "ja",
        today_date: "2026-09-21",
        today_names: "テスト担当",
        next_date: "2026-09-22",
        next_names: "次の担当",
      },
    ],
  ];

  const tested = new Set(cases.map(([method]) => method));
  for (const { path } of Object.values(proto.EmailComposer.service)) {
    const rpc = path.split("/").at(-1);
    const method = rpc[0].toLowerCase() + rpc.slice(1);
    if (!tested.has(method)) throw new Error(`No smoke test for RPC ${rpc}`);
  }

  for (const [method, request, expectedText] of cases) {
    const response = await unary(client, method, request);
    assertResponse(method, response);
    if (expectedText && !response.text.includes(expectedText)) {
      throw new Error(`${method} did not render ${expectedText}`);
    }
    if (method === "composeTaskDigest") {
      const headings = [...response.html.matchAll(/<h2\b[^>]*>([^<]*)<\/h2>/gi)];
      assert.deepEqual(
        headings.map(([, label]) => label.trim()),
        request.locale === "ja" ? ["今日", "明日"] : ["Today"],
        "Expected one heading per non-empty deadline group",
      );
      const prefix = request.locale === "ja" ? "【完了済み】" : "[Completed] ";
      for (const format of ["html", "text"]) {
        for (const item of request.items) {
          const marked = response[format].includes(prefix + item.title);
          if (!response[format].includes(item.title) || marked !== Boolean(item.completed)) {
            throw new Error(`Incorrect completion state for ${item.title} in ${format}`);
          }
        }
      }
      if ((response.html.match(/background-color:rgb\(243,244,246\)/g) ?? []).length !== 1) {
        throw new Error(`${method} did not gray out only the completed task`);
      }
    }
  }

  client.close();
  console.log(`production smoke test passed (${tested.size} gRPC methods)`);
  const clientCommand = process.argv.slice(2);
  if (clientCommand.length > 0) await verifyClients(address, clientCommand);
} catch (error) {
  if (output) process.stderr.write(output);
  throw error;
} finally {
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}
