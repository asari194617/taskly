export const TASKLY_MCP_URL = "https://mcp.taskly.iy0306.com/mcp";

export function tasklyMcpClientConfig(token = "<issued token>") {
  return JSON.stringify(
    {
      mcpServers: {
        taskly: {
          type: "http",
          url: TASKLY_MCP_URL,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}
