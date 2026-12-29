---
name: taskly-mcp
description: Connect to Taskly MCP to review school assignments, timetables, and academic events.
---

# Taskly MCP

Use the Streamable HTTP endpoint at https://mcp.taskly.iy0306.com/mcp. Obtain user authorization through a supported OAuth client or use a bearer token that the user created under **Settings > MCP**. Follow the [connection guide](https://taskly.iy0306.com/guide/mcp/).

- Use `tasks_list` with `scope: "all"` to find visible assignments. Report only incomplete assignments with `is_completed: false` and `is_completion_disabled: false` when the user asks what they still need to finish.
- Use `academic_terms` to find the term and class, then call `academic_timetable` for the requested dates. Use `academic_events` for the school calendar.
- Ask before changing or deleting an assignment when the user has not already authorized the specific change. Keep connection credentials out of replies and logs.
