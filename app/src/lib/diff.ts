// An edit's changes as rows to show: unchanged lines plain, removed red, added green, each
// with its line number in the file when the tool said where the edit landed.

/** One hunk of an edit's patch, as the Edit and Write tools report it (`structuredPatch`). */
export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export type DiffRow =
  | { kind: "same" | "add" | "del"; text: string; line?: number }
  /** Lines left out between two hunks. */
  | { kind: "gap" };

/** The tool's patch, if its result carries one (older or odd results: nothing). */
export function patchOf(result: unknown): Hunk[] | undefined {
  const p = (result as { structuredPatch?: unknown } | null)?.structuredPatch;
  if (!Array.isArray(p) || !p.length) return undefined;
  const ok = p.every((h) => h && typeof h.oldStart === "number" && typeof h.newStart === "number" && Array.isArray(h.lines));
  return ok ? (p as Hunk[]) : undefined;
}

/** A patch's rows, numbered as in the file: removed lines by the old file, the rest by the new. */
export function patchRows(hunks: Hunk[]): DiffRow[] {
  const rows: DiffRow[] = [];
  hunks.forEach((h, i) => {
    if (i > 0) rows.push({ kind: "gap" });
    let oldLine = h.oldStart;
    let newLine = h.newStart;
    for (const l of h.lines) {
      const sign = l[0];
      const text = l.slice(1);
      if (sign === "-") rows.push({ kind: "del", text, line: oldLine++ });
      else if (sign === "+") rows.push({ kind: "add", text, line: newLine++ });
      else if (sign === "\\") continue; // "\ No newline at end of file"
      else {
        rows.push({ kind: "same", text, line: newLine++ });
        oldLine++;
      }
    }
  });
  return rows;
}

/**
 * The rows between two texts when there's no patch (an edit waiting for approval): lines both
 * share stay plain, each change sits by what it replaced. No line numbers: where in the file
 * isn't known yet.
 */
export function lineDiff(before: string, after: string): DiffRow[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  // Shared first and last lines need no table.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const rows: DiffRow[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  if (x.length * y.length > 250_000) {
    // Too big to line up: all of the old, then all of the new.
    for (const text of x) rows.push({ kind: "del", text });
    for (const text of y) rows.push({ kind: "add", text });
  } else {
    // Longest common run of lines, then walk it.
    const n = x.length;
    const m = y.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) {
        rows.push({ kind: "same", text: x[i] });
        i++;
        j++;
      } else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) rows.push({ kind: "del", text: x[i++] });
      else rows.push({ kind: "add", text: y[j++] });
    }
  }
  for (const text of a.slice(a.length - end)) rows.push({ kind: "same", text });
  return rows;
}

/** Lines added and removed. */
export function countChanges(rows: DiffRow[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const r of rows) {
    if (r.kind === "add") added++;
    else if (r.kind === "del") removed++;
  }
  return { added, removed };
}

/** An edit tool's rows: from its patch once it has run, else from what it asks to change. */
export function editRows(name: string, input: Record<string, unknown>, patch: Hunk[] | undefined): DiffRow[] | null {
  if (patch) return patchRows(patch);
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  if (name === "Edit") return lineDiff(s(input.old_string), s(input.new_string));
  if (name === "MultiEdit" && Array.isArray(input.edits)) {
    const rows: DiffRow[] = [];
    (input.edits as { old_string?: string; new_string?: string }[]).forEach((e, i) => {
      if (i > 0) rows.push({ kind: "gap" });
      rows.push(...lineDiff(s(e.old_string), s(e.new_string)));
    });
    return rows;
  }
  if (name === "Write") return lineDiff("", s(input.content));
  return null;
}
