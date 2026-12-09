// What's typed in a message box (and the files waiting to go with it), kept while you're on
// another task, so it's still there when you come back. In memory only: a restart clears it.

const drafts = new Map<string, { text: string; files: unknown[] }>();

/** The message box's text and files as you left them (nothing kept: empty). */
export function recallDraft<F>(key: string): { text: string; files: F[] } {
  const d = drafts.get(key);
  return d ? { text: d.text, files: d.files as F[] } : { text: "", files: [] };
}

/** Keeps it (an empty box: forgotten, e.g. once sent). */
export function keepDraft(key: string, text: string, files: unknown[] = []) {
  if (text || files.length) drafts.set(key, { text, files });
  else drafts.delete(key);
}
