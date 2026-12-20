import { describe, expect, it } from "vitest";
import { TASKLY_MCP_URL, tasklyMcpClientConfig } from "./mcp-connection";

describe("Taskly MCP client configuration", () => {
  it("contains the production Streamable HTTP endpoint and bearer token", () => {
    const config = JSON.parse(tasklyMcpClientConfig("test-token"));

    expect(config.mcpServers.taskly).toEqual({
      type: "http",
      url: TASKLY_MCP_URL,
      headers: { Authorization: "Bearer test-token" },
    });
  });
});
