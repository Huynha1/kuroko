// What's kept of a tool's own account of its result (`tool_use_result`) in a chat's history.

/**
 * An edit's result keeps only its patch: the Edit and Write tools also hand back the whole
 * file as it was (and Write the whole new one), which the chat never shows and the history
 * needn't hold. Other results are kept as they are.
 */
export function slimToolResult<T>(msg: T): T {
  const r = (msg as { tool_use_result?: unknown }).tool_use_result as { structuredPatch?: unknown; filePath?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || !Array.isArray(r.structuredPatch)) return msg;
  return { ...msg, tool_use_result: { filePath: r.filePath, structuredPatch: r.structuredPatch } };
}
