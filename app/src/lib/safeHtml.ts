// HTML inside Markdown, as GitHub allows it in pull request descriptions and comments (bots use
// it a lot: <details> lists, <code>, tables). react-markdown shows raw HTML as text; this rehype
// step turns an allowlist of tags into real elements instead, with only safe attributes, across
// the pieces the Markdown parser split it into. Everything else (scripts, styles, iframes, event
// handlers) is dropped, keeping the text inside; <!-- comments --> go entirely.

type Node = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: Node[] };

const ALLOWED = new Set([
  "details", "summary", "ul", "ol", "li", "p", "br", "hr", "code", "pre", "kbd", "samp", "b", "strong", "i", "em", "u", "s", "del", "ins", "mark", "sub", "sup", "small",
  "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "a", "img", "span", "div", "dl", "dt", "dd",
]);
const VOID = new Set(["br", "hr", "img"]);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/** The attributes kept, per tag: links and images only to the web, details' open, table cells' spans. */
function propsOf(tag: string, attrs: string): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  for (let m = re.exec(attrs); m; m = re.exec(attrs)) {
    const name = m[1].toLowerCase();
    const value = decode(m[2] ?? m[3] ?? m[4] ?? "");
    if (tag === "details" && name === "open") props.open = true;
    else if (tag === "a" && name === "href" && /^(https?:|mailto:|#)/i.test(value)) props.href = value;
    else if (tag === "img" && name === "src" && /^https:\/\//i.test(value)) props.src = value;
    else if (tag === "img" && (name === "alt" || name === "width" || name === "height")) props[name] = value;
    else if ((tag === "td" || tag === "th") && (name === "colspan" || name === "rowspan") && /^\d+$/.test(value)) props[name === "colspan" ? "colSpan" : "rowSpan"] = Number(value);
    else if ((tag === "td" || tag === "th") && name === "align" && /^(left|right|center)$/i.test(value)) props.align = value.toLowerCase();
  }
  return props;
}

type Token = { kind: "open" | "close" | "text"; tag?: string; attrs?: string; self?: boolean; text?: string };

function tokens(html: string): Token[] {
  const out: Token[] = [];
  const re = /<!--[\s\S]*?(?:-->|$)|<\/?([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let at = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > at) out.push({ kind: "text", text: html.slice(at, m.index) });
    at = m.index + m[0].length;
    if (m[0].startsWith("<!--")) continue; // a comment: gone
    const tag = m[1].toLowerCase();
    if (m[0][1] === "/") out.push({ kind: "close", tag });
    else out.push({ kind: "open", tag, attrs: m[2] ?? "", self: /\/\s*$/.test(m[2] ?? "") });
  }
  if (at < html.length) out.push({ kind: "text", text: html.slice(at) });
  return out;
}

/** Rebuilds one parent's children: raw HTML pieces become elements, the nodes between them go inside. */
function rebuild(parent: Node) {
  const kids = parent.children ?? [];
  if (!kids.some((k) => k.type === "raw")) {
    for (const k of kids) if (k.children) rebuild(k);
    return;
  }
  const root: Node = { type: "root", children: [] };
  const stack: Node[] = [root];
  const top = () => stack[stack.length - 1];
  for (const k of kids) {
    if (k.type !== "raw") {
      if (k.children) rebuild(k);
      top().children!.push(k);
      continue;
    }
    for (const t of tokens(k.value ?? "")) {
      if (t.kind === "text") {
        if (t.text) top().children!.push({ type: "text", value: decode(t.text) });
      } else if (!ALLOWED.has(t.tag!)) {
        // Not allowed (script, style, iframe…): the tag goes; what's inside a script or style
        // is code, not text, but the parser keeps those as one piece, which goes with it.
        continue;
      } else if (t.kind === "open") {
        const el: Node = { type: "element", tagName: t.tag, properties: propsOf(t.tag!, t.attrs ?? ""), children: [] };
        top().children!.push(el);
        if (!VOID.has(t.tag!) && !t.self) stack.push(el);
      } else {
        const i = stack.map((n) => n.tagName).lastIndexOf(t.tag);
        if (i > 0) stack.length = i; // closes it (and anything left open inside it)
      }
    }
  }
  parent.children = root.children;
}

/** The rehype plugin. */
export function rehypeSafeHtml() {
  return (tree: Node) => {
    // <script>/<style> blocks: dropped whole (the parser gives each as one raw piece).
    const strip = (n: Node) => {
      if (n.children) n.children = n.children.filter((k) => !(k.type === "raw" && /^\s*<(script|style|iframe|object|embed)\b/i.test(k.value ?? ""))).map((k) => (strip(k), k));
    };
    strip(tree);
    rebuild(tree);
  };
}
