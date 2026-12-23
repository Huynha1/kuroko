import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CopyButton } from "@/components/chat/CopyButton";
import { useCopiedNote, useCopyFeedback } from "@/components/chat/CopyFeedback";
import { Code2 } from "lucide-react";
import { Callout } from "@/components/chat/Callout";
import { remarkGithub, remarkObsidian } from "@/lib/remarkObsidian";
import { languageName, resolveLang, useHighlighted } from "@/lib/highlight";
import { iconColor, languageIcon } from "@/lib/languageIcons";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { isWebUrl, openExternally, useOpenLink } from "@/lib/links";
import { fileLinkOf, filePathOf, isDocUrl, isFileLink } from "@/lib/docLinks";
import { cn } from "@/lib/utils";
import { nodeText, rehypeDrafts, type HastNode } from "@/lib/drafts";
import { rehypeSafeHtml } from "@/lib/safeHtml";
import { GithubImage, ReplyImage } from "@/components/chat/ReplyImage";
import { FileMenu } from "@/components/chat/FileMenu";

/**
 * A link in Claude's text. Click: opens in the app's browser (where is a
 * setting: beside the chat by default). ⌘-click: a background tab. Right-click:
 * Open in Kuroko / Open in default browser / Copy link. Never navigates the app itself.
 */
export function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const openLink = useOpenLink();
  const web = !!href && isWebUrl(href);
  const anchor = (
    <a
      href={href}
      title={href}
      // Pressing and dragging selects its text, as elsewhere in a reply (WebKit drags a link
      // away instead, so no highlight showed); a click that ends a selection doesn't open it.
      draggable={false}
      onClick={(e) => {
        e.preventDefault();
        if (!href) return;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.containsNode(e.currentTarget, true)) return;
        // A note (obsidian://open, or a .md file) opens in the side panel; other obsidian:// links in Obsidian.
        if (web || isDocUrl(href) || isFileLink(href)) openLink(href, { background: e.metaKey });
        else if (/^(mailto|obsidian):/i.test(href)) openExternally(href);
      }}
      className="cursor-pointer text-sky-400 underline decoration-sky-400/40 underline-offset-2 hover:decoration-sky-400"
    >
      {children}
    </a>
  );
  if (href && isFileLink(href)) return <FileMenu link={href}>{anchor}</FileMenu>;
  if (!web) return anchor;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{anchor}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => openLink(href!)}>Open in Kuroko</ContextMenuItem>
        <ContextMenuItem onSelect={() => openLink(href!, { external: true })}>Open in default browser</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(href!)}>Copy link</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A file path written as code (`app/src/App.tsx:42`): still code, but clicking opens the file in the side panel. */
function FilePath({ text, path, line }: { text: string; path: string; line: number | null }) {
  const openLink = useOpenLink();
  const open = (background = false) => openLink(fileLinkOf(path, line), { background });
  return (
    <FileMenu link={fileLinkOf(path, line)}>
    <code
      role="link"
      tabIndex={0}
      title={`Open ${path} in the side panel`}
      onClick={(e) => open(e.metaKey)}
      onKeyDown={(e) => e.key === "Enter" && open()}
      className="cursor-pointer rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] underline decoration-muted-foreground/30 underline-offset-2 hover:text-sky-300 hover:decoration-sky-400"
    >
      {text}
    </code>
    </FileMenu>
  );
}

/** A .md path written as code: still code, but clicking it opens the note in the side panel. */
function DocPath({ path }: { path: string }) {
  const openLink = useOpenLink();
  return (
    <code
      role="link"
      tabIndex={0}
      title="Open in the side panel"
      onClick={(e) => openLink(path, { background: e.metaKey })}
      onKeyDown={(e) => e.key === "Enter" && openLink(path)}
      className="cursor-pointer rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-sky-300 underline decoration-sky-400/30 underline-offset-2 hover:decoration-sky-400"
    >
      {path}
    </code>
  );
}

/**
 * Anything else written as code (a name, a command, a password, an address): a click copies it,
 * edged in blue, with "Copied" by the pointer, for a moment. An address opens with ⌘-click. Inside a link, the link has the click.
 */
function CopyCode({ children }: { children?: ReactNode }) {
  const openLink = useOpenLink();
  const copy = useCopyFeedback();
  const copied = useCopiedNote();
  const url = typeof children === "string" && /^https?:\/\/\S+$/i.test(children.trim()) ? children.trim() : null;
  return (
    <>
    <code
      title={url ? "Click to copy · ⌘-click to open" : "Click to copy"}
      onClick={(e) => {
        if (e.currentTarget.closest("a")) return;
        // Dragging over it to select isn't a click on it.
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.containsNode(e.currentTarget, true)) return;
        // In a fold's heading: copied, not folded.
        e.preventDefault();
        e.stopPropagation();
        if (url && e.metaKey) return openLink(url);
        const at = { clientX: e.clientX, clientY: e.clientY };
        void navigator.clipboard.writeText(e.currentTarget.textContent ?? "").then(
          () => {
            copy.onCopied();
            copied.show(at);
          },
          () => copied.show(at, false),
        );
      }}
      className={cn("cursor-pointer rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] [a_&]:cursor-[inherit] hover:bg-muted-foreground/25", copy.edge)}
    >
      {children}
    </code>
    {copied.note}
    </>
  );
}

// Styled by hand (no typography plugin): compact, readable in a narrow pane.
const COMPONENTS: Components = {
  p: ({ children }) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => <h1 className="mt-4 mb-2 text-base font-semibold text-foreground first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-4 mb-2 text-[15px] font-semibold text-foreground first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-3 mb-1.5 text-sm font-semibold text-foreground first:mt-0">{children}</h3>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ node, children }) => {
    const p = node?.properties;
    return typeof p?.dataCallout === "string" ? (
      <Callout type={p.dataCallout} title={String(p.dataCalloutTitle ?? "")} fold={p.dataCalloutFold as string | undefined}>
        {children}
      </Callout>
    ) : (
      <Quote>{children}</Quote>
    );
  },
  // An Obsidian #tag (notes only).
  span: ({ node, children, ...props }) =>
    node?.properties && "dataTag" in node.properties ? (
      <span className="rounded-full bg-violet-500/15 px-1.5 py-px text-[0.9em] text-violet-300">{children}</span>
    ) : (
      <span {...props}>{children}</span>
    ),
  hr: () => <hr className="my-4 border-border" />,
  section: ({ node, children, ...props }) =>
    node?.properties && "dataDraft" in node.properties ? <Draft>{children}</Draft> : <section {...props}>{children}</section>,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  img: ({ src, alt }) => <ReplyImage src={typeof src === "string" ? src : undefined} alt={alt} />,
  pre: ({ node }) => <CodeBlock node={node as HastNode | undefined} />,
  code: ({ className, children }) =>
    // Fenced blocks get a language class and sit inside <pre>; inline code doesn't.
    className ? (
      <code className={className}>{children}</code>
    ) : typeof children === "string" && isDocUrl(children.trim()) ? (
      // A path to a .md file in backticks: opens in the side panel too.
      <DocPath path={children.trim()} />
    ) : typeof children === "string" && filePathOf(children) ? (
      // Any other file path in backticks: opens the file in its own side panel tab.
      <FilePath text={children} {...filePathOf(children)!} />
    ) : (
      <CopyCode>{children}</CopyCode>
    ),
  // Light tables: no grid, a soft header row, faint lines between rows, room to breathe.
  table: ({ children }) => <WideTable>{children}</WideTable>,
  thead: ({ children }) => <thead className="bg-muted/40">{children}</thead>,
  // Cells wrap at spaces (break-word, not the body's "anywhere"): "anywhere" lets a column
  // shrink to one letter, so a short first column ("Heading") was set a letter per line.
  th: ({ children }) => <th className="border-b px-3 py-2 text-left align-bottom text-[0.92em] font-medium text-muted-foreground [overflow-wrap:break-word]">{children}</th>,
  td: ({ children }) => <td className="border-b border-border/50 px-3 py-2 align-top leading-relaxed [overflow-wrap:break-word]">{children}</td>,
};

/**
 * A table, scrolling sideways when it's wider than the text: an edge with more past it fades, so
 * a cut-off column reads as "scroll", and the scrollbar is thin (the full one left a blank strip
 * under the last row).
 */
function WideTable({ children }: { children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const next = { left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 };
    setMore((was) => (was.left === next.left && was.right === next.right ? was : next));
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The room changes (a panel resized), or the table does (a reply still being written).
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [measure]);
  const fade = "pointer-events-none absolute inset-y-0 w-12 from-background to-transparent transition-opacity duration-200";
  return (
    <div className="relative my-3 overflow-hidden rounded-lg border">
      <div
        ref={box}
        onScroll={measure}
        className="overflow-x-auto overscroll-x-contain [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30 [&::-webkit-scrollbar-track]:bg-transparent"
      >
        <table className="w-full border-collapse text-[0.92em] [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-muted/30">{children}</table>
      </div>
      <div aria-hidden className={cn(fade, "left-0 bg-gradient-to-r", more.left ? "opacity-100" : "opacity-0")} />
      <div aria-hidden className={cn(fade, "right-0 bg-gradient-to-l", more.right ? "opacity-100" : "opacity-0")} />
    </div>
  );
}

/**
 * A quote block, with a copy button in its corner. Claude puts a draft the user will
 * send (a message, an email, a description) in one, so the button copies just that
 * text, without the lines around it.
 */
function Quote({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLQuoteElement>(null);
  const copy = useCopyFeedback();
  return (
    <div className="group/quote relative my-2">
      <blockquote
        ref={ref}
        className={cn(
          "border-l-2 pr-9 pl-3 text-muted-foreground transition-colors duration-200",
          copy.aiming && "border-sky-500/70 text-foreground/90",
        )}
      >
        {children}
      </blockquote>
      {copy.flash}
      <div {...copy.aimProps} className="absolute top-0 right-0">
        <CopyButton
          getText={() => quoteText(ref.current)}
          label="Copy quote"
          onCopied={copy.onCopied}
          // Always shown (dimmed until pointed at): a quote is usually a draft to copy.
          className="bg-background/80 opacity-60 backdrop-blur transition-opacity group-hover/quote:opacity-100 focus-visible:opacity-100"
        />
      </div>
    </div>
  );
}

/**
 * Text between two horizontal rules: Claude often sets a draft apart that way instead
 * of quoting it. It keeps its look; a copy button in its corner copies just that text.
 */
function Draft({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const copy = useCopyFeedback();
  return (
    <div className="group/quote relative">
      <div ref={ref} className={cn("pr-9 transition-colors duration-200", copy.aiming && "text-foreground")}>
        {children}
      </div>
      {copy.flash}
      <div {...copy.aimProps} className="absolute top-0 right-0">
        <CopyButton
          getText={() => quoteText(ref.current)}
          label="Copy this part"
          onCopied={copy.onCopied}
          className="bg-background/80 opacity-60 backdrop-blur transition-opacity group-hover/quote:opacity-100 focus-visible:opacity-100"
        />
      </div>
    </div>
  );
}

/**
 * Links as react-markdown makes them safe, except an image's inline data and file:// paths,
 * which it would blank out: ReplyImage shows those (a file is read by the daemon).
 */
function urlTransform(url: string, key: string, node: { tagName?: string }): string {
  if (node.tagName === "img" && key === "src" && /^(data:image\/|file:\/\/)/i.test(url)) return url;
  // Links to notes: obsidian:// and file:// (both open in the side panel, see Link).
  if (node.tagName === "a" && key === "href" && /^(obsidian|file):\/\//i.test(url)) return url;
  return defaultUrlTransform(url);
}

/** A quote's text as the user would paste it: paragraphs a blank line apart, nothing trailing. */
function quoteText(el: HTMLElement | null): string {
  if (!el) return "";
  return el.innerText.replace(/\n{3,}/g, "\n\n").trim();
}


/**
 * A fenced code block: a header with its language (logo and name) and a copy button,
 * then the code in its language's colours (lib/highlight.ts). Plain until the grammar
 * has loaded, and for languages it has none for.
 */
function CodeBlock({ node }: { node?: HastNode }) {
  const codeNode = node?.children?.find((c) => c.tagName === "code");
  const fence = ((codeNode?.properties?.className as string[] | undefined) ?? []).find((c) => c.startsWith("language-"))?.slice(9) ?? null;
  const code = nodeText(codeNode).replace(/\n$/, "");
  const lang = resolveLang(fence);
  const tokens = useHighlighted(code, lang);
  const icon = languageIcon(lang);
  // Pointing at the copy button turns the block's border blue; copying makes that border
  // pulse brighter and bolder, then fade back (no second outline round it).
  const copy = useCopyFeedback();
  return (
    <div
      className={cn(
        "group/code my-2 overflow-hidden rounded-md border bg-muted/40 transition-colors duration-200",
        copy.aiming && "border-sky-500/70 bg-muted/60",
        copy.pulse,
      )}
    >
      <div className="flex h-7 items-center gap-1.5 border-b border-border/60 pr-1 pl-3 text-[11px] text-muted-foreground">
        {icon ? (
          <svg viewBox="0 0 24 24" className="size-3 shrink-0" fill={iconColor(icon) ?? "currentColor"} aria-hidden>
            <path d={icon.path} />
          </svg>
        ) : (
          fence && <Code2 className="size-3 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">{fence ? languageName(fence) : ""}</span>
        <span {...copy.aimProps} className="flex">
          <CopyButton
            text={code}
            label="Copy code"
            onCopied={copy.onCopied}
            className="size-5 opacity-0 transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100"
          />
        </span>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
        <code>
          {tokens
            ? tokens.map((line, i) => (
                <span key={i}>
                  {line.map((t, j) => (
                    <span key={j} style={{ color: t.color, fontStyle: t.fontStyle === 1 ? "italic" : undefined }}>
                      {t.content}
                    </span>
                  ))}
                  {i < tokens.length - 1 ? "\n" : null}
                </span>
              ))
            : code}
        </code>
      </pre>
    </div>
  );
}

/**
 * For a reply being written: wraps the text in pieces, one per revealed chunk, each in
 * a span that fades in once when it appears (index.css, .reply-fresh). `bounds` are
 * where each chunk starts in the Markdown source; earlier pieces keep their place, so
 * only the newest one animates.
 */
function rehypeChunks(bounds: number[]) {
  type Node = { type: string; value?: string; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } }; tagName?: string; properties?: Record<string, unknown> };
  const piece = (value: string): Node => ({ type: "element", tagName: "span", properties: { className: ["reply-fresh"] }, children: [{ type: "text", value }] });
  return () => (tree: Node) => {
    const walk = (node: Node) => {
      if (!node.children) return;
      const out: Node[] = [];
      for (const child of node.children) {
        const start = child.position?.start.offset;
        if (child.type !== "text" || start == null || !child.value) {
          walk(child);
          out.push(child);
          continue;
        }
        // Cut this text where chunks begin inside it.
        const value = child.value;
        const cuts = bounds.map((b) => b - start).filter((c) => c > 0 && c < value.length);
        let from = 0;
        for (const c of [...cuts, value.length]) {
          out.push(piece(value.slice(from, c)));
          from = c;
        }
      }
      node.children = out;
    };
    walk(tree);
  };
}

/** GitHub text: its pictures sit in the line (icons, badges), not each on its own. */
const GITHUB_COMPONENTS: Components = {
  ...COMPONENTS,
  img: ({ src, alt, width, height }) => <GithubImage src={typeof src === "string" ? src : undefined} alt={alt} width={width} height={height} />,
};

export const Markdown = memo(function Markdown({
  text,
  className,
  chunks,
  drafts = true,
  obsidian = false,
  html = false,
}: {
  text: string;
  className?: string;
  chunks?: number[];
  /** Copy buttons on drafts in it (Claude's replies; not your own messages). */
  drafts?: boolean;
  /** An Obsidian note: callouts, #tags, and a line break is a new line. */
  obsidian?: boolean;
  /** GitHub text (a pull request's description and comments): its HTML shown as GitHub does, safe tags only. Off elsewhere, so a bare tag in a chat reply stays readable text. */
  html?: boolean;
}) {
  // HTML in it (GitHub's <details>, <code>, tables): real elements, safe ones only.
  const plugins = [...(html ? [rehypeSafeHtml] : []), ...(chunks ? [rehypeChunks(chunks)] : []), ...(drafts ? [rehypeDrafts] : [])];
  return (
    // Body text a touch softer than white (as T3 Code does): long replies are easier on
    // the eyes, and headings and bold, at full white, stand out from it.
    <div className={cn("md-body text-sm text-foreground/90 transition-colors duration-200 [overflow-wrap:anywhere]", className)}>
      <ReactMarkdown remarkPlugins={obsidian ? [remarkGfm, remarkObsidian] : html ? [remarkGfm, remarkGithub] : [remarkGfm]} rehypePlugins={plugins} components={html ? GITHUB_COMPONENTS : COMPONENTS} urlTransform={urlTransform}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
