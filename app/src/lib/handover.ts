// What a task takes with it when it moves between windows: things kept only in memory, that the
// other window's page can't read for itself. Its tabs and layout are saved, so they need no help.

import { putDrafts, takeDrafts, type SavedDraft } from "@/lib/composerDrafts";
import { putPanel, takePanel, type PanelHandover } from "@/lib/sidePanel";

export interface Handover {
  drafts: SavedDraft[];
  panel: PanelHandover | null;
}

/** Takes it out of this window (once the task is no longer shown here). */
export function giveTask(taskId: string): Handover {
  const panel = takePanel(taskId);
  const sides = (panel?.chats ?? []).map(([id]) => `side:${id}`);
  return { drafts: takeDrafts((key) => key.startsWith(`chat:${taskId}:`) || sides.includes(key)), panel };
}

/** Puts it in this window (before the task is shown here). */
export function receiveTask(taskId: string, state: Handover) {
  putDrafts(state.drafts);
  if (state.panel) putPanel(taskId, state.panel);
}
