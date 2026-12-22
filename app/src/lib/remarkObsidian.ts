// What Obsidian shows differently from plain Markdown, for notes in the side panel:
// - callouts: "> [!warning] Title" is a coloured box with an icon, not a quote;
//   "[!note]-" starts folded, "[!note]+" open and foldable;
// - #tags are pills;
// - a single line break is a new line (Obsidian's default), not a space.

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

const SKIP = new Set(["code", "inlineCode", "link", "linkReference", "html"]);
const TAG = /(^|[\s(])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;
const CALLOUT = /^\[!([\w-]+)\]([+-]?)[ \t]*/;

export function remarkObsidian() {
  return (tree: Node) => {
    callouts(tree);
    inline(tree);
  };
}

/**
 * GitHub's comments and pull request descriptions, where they differ from plain Markdown the same
 * way: "> [!WARNING]" is a coloured box, and a single line break is a new line.
 */
export function remarkGithub() {
  return (tree: Node) => {
    callouts(tree);
    breaks(tree);
  };
}

function breaks(node: Node) {
  if (!node.children) return;
  node.children = node.children.flatMap((child): Node[] => {
    if (child.type !== "text") {
      breaks(child);
      return [child];
    }
    return child.value!.split("\n").flatMap((line, i): Node[] => [...(i ? [{ type: "break" }] : []), ...(line ? [{ type: "text", value: line }] : [])]);
  });
}

function callouts(node: Node) {
  for (const child of node.children ?? []) {
    if (child.type === "blockquote") callout(child);
    callouts(child);
  }
}

function callout(quote: Node) {
  const para = quote.children?.[0];
  const first = para?.type === "paragraph" ? para.children?.[0] : undefined;
  const m = first?.type === "text" ? first.value!.match(CALLOUT) : null;
  if (!para || !first || !m) return;
  first.value = first.value!.slice(m[0].length);
  // The title: the rest of the first line (it may run over several inline nodes).
  let title = "";
  const inlines = para.children!;
  while (inlines.length) {
    const n = inlines[0];
    if (n.type === "text") {
      const nl = n.value!.indexOf("\n");
      if (nl >= 0) {
        title += n.value!.slice(0, nl);
        n.value = n.value!.slice(nl + 1);
        break;
      }
      title += n.value;
    } else if (n.type === "break") {
      inlines.shift();
      break;
    } else {
      title += plain(n);
    }
    inlines.shift();
  }
  if (!inlines.length || inlines.every((n) => n.type === "text" && !n.value!.trim())) quote.children!.shift();
  const type = m[1].toLowerCase();
  quote.data = {
    hProperties: {
      dataCallout: type,
      dataCalloutTitle: title.trim() || type[0].toUpperCase() + type.slice(1),
      dataCalloutFold: m[2] || undefined,
    },
  };
}

function plain(n: Node): string {
  return n.value ?? (n.children ?? []).map(plain).join("");
}

/** Tags and line breaks, in text outside code and links. */
function inline(node: Node) {
  if (!node.children) return;
  const out: Node[] = [];
  for (const child of node.children) {
    if (child.type !== "text") {
      if (!SKIP.has(child.type)) inline(child);
      out.push(child);
      continue;
    }
    const lines = child.value!.split("\n");
    lines.forEach((line, i) => {
      if (i) out.push({ type: "break" });
      out.push(...tags(line));
    });
  }
  node.children = out;
}

function tags(text: string): Node[] {
  const out: Node[] = [];
  let at = 0;
  for (const m of text.matchAll(TAG)) {
    const start = m.index! + m[1].length;
    if (start > at) out.push({ type: "text", value: text.slice(at, start) });
    out.push({ type: "text", value: `#${m[2]}`, data: { hName: "span", hProperties: { dataTag: m[2] } } });
    at = start + m[2].length + 1;
  }
  if (at < text.length || !out.length) out.push({ type: "text", value: text.slice(at) });
  return out;
}
