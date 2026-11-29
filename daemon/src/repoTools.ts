// The use_repo tool: how a chat's agent gets a repo to work on. It names the repo
// (a name the app knows, a path in it, or a GitHub owner/name); the app registers
// it if new (cloning it if it isn't on this Mac), makes the task's own working copy
// on the task's branch, and answers with that copy's path to work in. Agents never
// edit the user's own checkout (see the safety net in chats.ts).

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Repo, TaskRepo } from "./protocol.ts";

export const REPO_SERVER = "kuroko";
/** Runs without asking: it only makes a working copy in the task's own folder. */
export const REPO_TOOLS = [`mcp__${REPO_SERVER}__use_repo`];

type Use = (taskId: string, spec: string) => Promise<{ repo: Repo; tr: TaskRepo; added: boolean }>;
let use: Use = () => Promise.reject(new Error("Not ready"));

/** Set by main.ts: attaching a repo changes the task, so it runs in the task queue and refreshes the app. */
export function setUseRepo(fn: Use) {
  use = fn;
}

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

export function repoServer(taskId: string) {
  return createSdkMcpServer({
    name: REPO_SERVER,
    version: "1.0.0",
    tools: [
      tool(
        "use_repo",
        "Find a repo and get this task's own working copy of it. Use it whenever the user names a repo, project or app, instead of searching the disk, and before changing any repo's files. Give the repo's name (as the user calls it), a path inside it, or a GitHub owner/name or URL (cloned if not on this Mac). Returns the folder to work in: read, edit, build and commit there, never in the user's own checkout. Calling it again for the same repo returns the same folder.",
        { repo: z.string().describe("The repo: a name, a path in it, or a GitHub owner/name or URL") },
        async ({ repo }) => {
          try {
            const { repo: r, tr, added } = await use(taskId, repo);
            return text(
              `${added ? "Made" : "Already had"} this task's copy of ${r.name}: ${tr.worktreePath}\n` +
                `Work in that folder (same paths as the user's checkout at ${r.repoPath}, which you must not edit). ` +
                `It started from the latest ${tr.baseBranch}; the task's branch is created when it has changes, and commits go there.`,
            );
          } catch (err) {
            return { ...text(`Couldn't get the repo: ${(err as Error).message}`), isError: true };
          }
        },
      ),
    ],
  });
}
