package main

import (
	"cmp"
	"context"
	"log"
	"os"

	"github.com/asari194617/taskly/apps/mcp/internal/bridge"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func main() {
	server, err := bridge.New(
		cmp.Or(os.Getenv("TASKLY_MCP_BASE_URL"), "http://localhost:3066"),
		cmp.Or(os.Getenv("TASKLY_MCP_TOKEN"), os.Getenv("MCP_TOKEN")),
	)
	if err != nil {
		log.Fatal(err)
	}
	if err := server.Run(context.Background(), &mcp.StdioTransport{}); err != nil {
		log.Fatal(err)
	}
}
