import { memo, useRef, type ReactNode } from "react";
import { CopyButton } from "@/components/chat/CopyButton";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { isWebUrl, openExternally, useOpenLink } from "@/lib/links";
import { cn } from "@/lib/utils";

/**
 * A link in Claude's text. Click: opens in the app's browser (where is a
 * setting: beside the chat by default). ⌘-click: a background tab. Right-click:
 * Open in Kuroko / Open in default browser / Copy link. Never navigates the app itself.
 */
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const openLink = useOpenLink();
  const web = !!href && isWebUrl(href);
  const anchor = (
    <a
      href={href}
      title={href}
      onClick={(e) => {
        e.preventDefault();
        if (!href) return;
        if (web) openLink(href, { background: e.metaKey });
        else if (/^mailto:/i.test(href)) openExternally(href);
      }}
      className="cursor-pointer text-sky-400 underline decoration-sky-400/40 underline-offset-2 hover:decoration-sky-400"
    >
      {children}
    </a>
  );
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

// Styled by hand (no typography plugin): compact, readable in a narrow pane.
const COMPONENTS: Components = {
  p: ({ children }) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => <h1 className="mt-4 mb-2 text-base font-semibold first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-4 mb-2 text-[15px] font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</h3>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr className="my-4 border-border" />,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ className, children }) =>
    // Fenced blocks get a language class and sit inside <pre>; inline code doesn't.
    className ? (
      <code className={className}>{children}</code>
    ) : (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
    ),
  // Light tables: no grid, a soft header row, faint lines between rows, room to breathe.
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border">
      <table className="w-full border-collapse text-[0.92em] [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-muted/30">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-muted/40">{children}</thead>,
  th: ({ children }) => <th className="border-b px-3 py-2 text-left align-bottom text-[0.92em] font-medium text-muted-foreground">{children}</th>,
  td: ({ children }) => <td className="border-b border-border/50 px-3 py-2 align-top leading-relaxed">{children}</td>,
};

/** A fenced code block, with a copy button in its corner. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  return (
    <div className="group/code relative my-2">
      <pre ref={ref} className="overflow-x-auto rounded-md border bg-muted/40 p-3 pr-10 font-mono text-xs leading-relaxed">
        {children}
      </pre>
      <CopyButton
        getText={() => ref.current?.innerText.replace(/\n$/, "") ?? ""}
        label="Copy code"
        className="absolute top-1.5 right-1.5 bg-background/80 opacity-0 backdrop-blur transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100"
      />
    </div>
  );
}

export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("text-sm [overflow-wrap:anywhere]", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
