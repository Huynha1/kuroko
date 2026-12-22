// What's new's short lines (Settings → About), from a release's CHANGELOG notes.

/**
 * A release's changes as one short line each, for What's new: each entry's **bold headline**, or
 * (older entries, written before headlines) its first sentence, cut at its first clause break and at ~80 characters.
 * Only top-level entries ("- " at the line start); their details stay for GitHub's notes.
 */
export function headlines(notes: string): string[] {
  const entries: string[] = [];
  for (const line of notes.split("\n")) {
    if (/^[-*] /.test(line)) entries.push(line.slice(2));
    else if (entries.length && /^\s+\S/.test(line) && !/^\s+[-*] /.test(line)) entries[entries.length - 1] += ` ${line.trim()}`;
  }
  return entries.map((e) => {
    const bold = /^\*\*(.+?)\*\*/.exec(e);
    if (bold) return bold[1].replace(/[.:]$/, "");
    // The first sentence: up to a full stop followed by a space and a capital (not "v0.1.5" or "e.g.").
    let line = (/^(.+?[.!?])(?=\s+[A-Z(]|$)/.exec(e.trim())?.[1] ?? e.trim()).replace(/[.:]$/, "");
    // Still long: up to its first clause break (": ", " (", "; ", " — "), then a word boundary.
    if (line.length > 70) {
      const cut = [": ", " (", "; ", " — "].map((b) => line.indexOf(b, 30)).filter((i) => i > 0);
      if (cut.length) line = line.slice(0, Math.min(...cut));
    }
    return line.length > 80 ? `${line.slice(0, 77).replace(/\s+\S*$/, "")}…` : line;
  });
}
