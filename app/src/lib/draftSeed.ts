// A message box's starting text, for a chat that's about to open: "Continue in new
// chat" puts its handoff note there, for the user to read and edit before sending.

const seeds = new Map<string, string>();
const key = (taskId: string, tabKey: string) => `${taskId}:${tabKey}`;

export function seedDraft(taskId: string, tabKey: string, text: string) {
  seeds.set(key(taskId, tabKey), text);
}

/** The text waiting for this chat's message box, if any (taken: used once). */
export function takeDraftSeed(taskId: string, tabKey: string): string | undefined {
  const k = key(taskId, tabKey);
  const text = seeds.get(k);
  seeds.delete(k);
  return text;
}
