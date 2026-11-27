// Shared bits for MCP servers: who logs them in where, and which states are worth flagging.

import { openUrl } from "@tauri-apps/plugin-opener";
import type { McpServer } from "@/types";

/** claude.ai connectors are linked on claude.ai, not through Claude Code's /mcp. */
export const isConnector = (s: McpServer) => s.scope === "claudeai" || s.name.startsWith("claude.ai ");

export function openConnectorSettings() {
  void openUrl("https://claude.ai/settings/connectors").catch(() => {});
}

/**
 * Servers that need attention: failed ones, and ones waiting for a login. A
 * claude.ai connector that was never linked isn't counted: that's a choice,
 * not something broken.
 */
export function mcpProblems(list: McpServer[]): { failed: McpServer[]; login: McpServer[] } {
  return {
    failed: list.filter((s) => s.status === "failed"),
    login: list.filter((s) => s.status === "needs-auth" && !isConnector(s)),
  };
}
