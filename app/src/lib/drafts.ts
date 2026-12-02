// Drafts in Claude's replies: text meant for the user to send, given a copy button of its
// own (Markdown.tsx). Found in the reply's HTML tree (hast) before it's drawn.

/** A node in the reply's HTML tree (hast), as far as this needs. */
export type HastNode = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] };

/** A node's text, all of it (a streaming reply's chunks are spans inside it). */
export const nodeText = (n: HastNode | undefined): string => (!n ? "" : n.type === "text" ? (n.value ?? "") : (n.children ?? []).map(nodeText).join(""));

/** Wraps what sits between each pair of top-level rules (---) in a section marked as a draft. */
export function rehypeDrafts() {
  type Node = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: Node[] };
  return (tree: Node) => {
    const kids = tree.children ?? [];
    const out: Node[] = [];
    let open: Node[] | null = null;
    for (const k of kids) {
      if (k.type === "element" && k.tagName === "hr") {
        if (open && open.some((n) => n.type === "element")) {
          out.push({ type: "element", tagName: "section", properties: { dataDraft: "" }, children: open });
          out.push(k);
          open = null;
        } else {
          if (open) out.push(...open);
          out.push(k);
          open = [];
        }
        continue;
      }
      if (open) open.push(k);
      else out.push(k);
    }
    if (open) out.push(...open);
    tree.children = leadIns(out);
  };
}

/**
 * A lead-in like "Here's a message you can send:" with the draft as plain paragraphs
 * after it (Claude doesn't always quote it as asked): what follows, up to a rule or
 * heading, is the draft. A closing question ("Want it shorter?") stays outside.
 */
const LEAD_IN = /\b(message|email|e-mail|reply|response|text|dm|post|tweet|description|draft|announcement|caption|blurb|intro|bio|letter|pitch)\b.{0,60}:$/i;
// …and it's offered for sending, not describing something ("The response has three fields:").
const CUE = /^(here['’]?s|here is|draft|suggested|something like|you could|try)\b|\b(send|paste|copy|post|share|forward|use)\b/i;
export function leadIns(kids: HastNode[]): HastNode[] {
  const isEl = (n: HastNode) => n.type === "element";
  const out: HastNode[] = [];
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i];
    out.push(k);
    const lead = isEl(k) && k.tagName === "p" ? nodeText(k).trim() : "";
    if (!lead || lead.length > 140 || !LEAD_IN.test(lead) || !CUE.test(lead)) continue;
    let end = i + 1;
    while (end < kids.length && !(isEl(kids[end]) && /^(hr|h[1-6]|section|blockquote|pre)$/.test(kids[end].tagName!))) end++;
    const body = kids.slice(i + 1, end);
    const els = body.filter(isEl);
    // A trailing question to the user isn't part of it.
    while (els.length > 1 && els[els.length - 1].tagName === "p" && nodeText(els[els.length - 1]).trim().endsWith("?")) {
      const last = els.pop()!;
      body.splice(body.indexOf(last));
    }
    if (!els.length || !els.every((n) => /^(p|ul|ol)$/.test(n.tagName!))) continue;
    out.push({ type: "element", tagName: "section", properties: { dataDraft: "" }, children: body });
    i += body.length;
  }
  return out;
}
