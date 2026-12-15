// The message box's text: CodeMirror, showing Markdown as you type it (as Obsidian's live
// preview does). **bold** shows bold with its stars hidden; put the cursor in it (or
// backspace into it) and the stars come back to edit. Same for _italic_, `code`, ~~struck~~,
// links, headings, lists and quotes. The text itself stays plain Markdown: that's what's
// sent, and what the "/" menu, file tags and formatting buttons work on.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { splitUrls } from "@/lib/urls";
import { Compartment, EditorSelection, EditorState, Prec, Transaction, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, placeholder as cmPlaceholder, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import type { TextTarget } from "@/components/chat/Formatting";
import { cn } from "@/lib/utils";

/** The editor as the formatting helpers see it, plus a new line at the cursor. */
export type EditorTarget = TextTarget & { newline: () => void };

export interface MarkdownEditorHandle {
  focus: () => void;
  /** The text and selection now, to format or to put file tags at. */
  target: () => EditorTarget | null;
}

// ── Live preview ────────────────────────────────────────────────────────────

/** Spans styled whole (stars and all; the stars are hidden or dimmed below). */
const STYLE: Record<string, string> = {
  StrongEmphasis: "cm-md-strong",
  Emphasis: "cm-md-em",
  Strikethrough: "cm-md-strike",
  InlineCode: "cm-md-code",
  Link: "cm-md-link",
  ATXHeading1: "cm-md-h1",
  ATXHeading2: "cm-md-h2",
  ATXHeading3: "cm-md-h3",
  ATXHeading4: "cm-md-h3",
  ATXHeading5: "cm-md-h3",
  ATXHeading6: "cm-md-h3",
};
/** Markup inside a span: hidden unless the cursor is in that span. */
const INLINE_MARKS = new Set(["EmphasisMark", "StrikethroughMark", "LinkMark", "URL"]);

class Bullet extends WidgetType {
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-bullet";
    el.textContent = "•";
    return el;
  }
  eq() {
    return true;
  }
}
const BULLET = Decoration.replace({ widget: new Bullet() });
const HIDE = Decoration.replace({});
const DIM = Decoration.mark({ class: "cm-md-mark" });

function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const sel = state.selection.ranges;
  const touches = (from: number, to: number) => sel.some((r) => r.from <= to && r.to >= from);
  const onLine = (pos: number) => {
    const line = state.doc.lineAt(pos);
    return touches(line.from, line.to);
  };
  const out: Range<Decoration>[] = [];
  const lines = new Set<number>();
  const lineClass = (pos: number, cls: string) => {
    const line = state.doc.lineAt(pos);
    if (lines.has(line.from)) return;
    lines.add(line.from);
    out.push(Decoration.line({ class: cls }).range(line.from));
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        const cls = STYLE[name];
        if (cls && node.to > node.from) out.push(Decoration.mark({ class: cls }).range(node.from, node.to));

        if (name === "FencedCode") {
          for (let pos = node.from; pos <= node.to; ) {
            const line = state.doc.lineAt(pos);
            lineClass(line.from, "cm-md-codeblock");
            pos = line.to + 1;
          }
          return;
        }
        if (name === "Blockquote") {
          for (let pos = node.from; pos <= node.to; ) {
            const line = state.doc.lineAt(pos);
            lineClass(line.from, "cm-md-quote");
            pos = line.to + 1;
          }
        }

        if (INLINE_MARKS.has(name) || (name === "CodeMark" && node.node.parent?.name === "InlineCode")) {
          const parent = node.node.parent;
          // A link's URL is its own node inside the link: what counts is the whole link.
          const span = parent ?? node;
          if (name === "URL" && parent?.name !== "Link") return;
          out.push((touches(span.from, span.to) ? DIM : HIDE).range(node.from, node.to));
          return;
        }
        if (name === "CodeMark" || name === "CodeInfo") {
          out.push(DIM.range(node.from, node.to));
          return;
        }
        if (name === "HeaderMark") {
          // "## " goes, space and all, unless you're on the heading's line.
          const end = state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
          out.push((onLine(node.from) ? DIM : HIDE).range(node.from, end));
          return;
        }
        if (name === "QuoteMark") {
          const end = state.doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
          out.push((onLine(node.from) ? DIM : HIDE).range(node.from, end));
          return;
        }
        if (name === "ListMark") {
          const text = state.doc.sliceString(node.from, node.to);
          // "-", "*" or "+" shows as a bullet; numbers stay, tinted.
          if (/^[-*+]$/.test(text) && !touches(node.from, node.to + 1)) out.push(BULLET.range(node.from, node.to));
          else out.push(Decoration.mark({ class: "cm-md-listmark" }).range(node.from, node.to));
        }
      },
    });
  }
  return Decoration.set(out, true);
}

const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = decorate(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// ── Links ───────────────────────────────────────────────────────────────────

/** Web links typed or pasted in the box: shown as links (a click opens one; see below). */
function decorateUrls(view: EditorView, tip: string): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    let at = from;
    for (const part of splitUrls(view.state.doc.sliceString(from, to))) {
      if (part.url) out.push(Decoration.mark({ class: "cm-url", attributes: { "data-url": part.url, title: `${part.url}\n${tip}` } }).range(at, at + part.text.length));
      at += part.text.length;
    }
  }
  return Decoration.set(out, true);
}

const urlMarks = (tip: string) =>
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = decorateUrls(view, tip);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.decorations = decorateUrls(u.view, tip);
      }
    },
    { decorations: (v) => v.decorations },
  );

const urlAt = (e: MouseEvent) => (e.target as Element | null)?.closest?.("[data-url]")?.getAttribute("data-url") ?? null;

/** How a link in the box is opened: as links open elsewhere (the task's side panel, by default). */
export type OpenEditorLink = (url: string, opts?: { background?: boolean; external?: boolean }) => void;

/** Right-click on a link in the box: open it here or in your browser, or copy it. */
function LinkMenu({ x, y, url, onOpen, onClose }: { x: number; y: number; url: string; onOpen: OpenEditorLink; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);
  const item = (label: string, act: () => void) => (
    <button
      onClick={() => {
        act();
        onClose();
      }}
      className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground"
    >
      {label}
    </button>
  );
  // Kept on screen: opened near the bottom (where the box is), it goes up from the pointer.
  const style: CSSProperties = { left: Math.min(x, window.innerWidth - 220), ...(y > window.innerHeight - 140 ? { bottom: window.innerHeight - y } : { top: y }) };
  return createPortal(
    <div ref={menu} role="menu" style={style} className="fixed z-50 min-w-[12rem] rounded-md border bg-popover p-1 text-popover-foreground shadow-md duration-100 animate-in fade-in-0 zoom-in-95">
      {item("Open in Kuroko", () => onOpen(url))}
      {item("Open in default browser", () => onOpen(url, { external: true }))}
      <div className="-mx-1 my-1 h-px bg-border" />
      {item("Copy link", () => void navigator.clipboard.writeText(url))}
    </div>,
    document.body,
  );
}

// ── The component ───────────────────────────────────────────────────────────

const theme = EditorView.theme({
  "&": { maxHeight: "inherit", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit", overflowX: "hidden", overflowY: "auto" },
  ".cm-content": { padding: "0", caretColor: "currentColor" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: "var(--muted-foreground)" },
});

export const MarkdownEditor = forwardRef<
  MarkdownEditorHandle,
  {
    value: string;
    onChange: (value: string) => void;
    /** Return true when the key was handled (it then goes no further). */
    onKeyDown?: (e: KeyboardEvent, target: EditorTarget) => boolean;
    /** Pasted files (a screenshot): where the cursor was, so their tags go there. Without it,
     *  a paste with files pastes its text as usual. */
    onPasteFiles?: (files: FileList, at: { start: number; end: number }) => void;
    placeholder: string;
    disabled?: boolean;
    /** Focus the box whenever this changes (the chat shown in it). */
    focusKey?: string | null;
    className?: string;
    style?: CSSProperties;
    /** Links in the text are clickable when given: a click opens one (⌘-click in the background). */
    onOpenLink?: OpenEditorLink;
    /** "cmd": a plain click on a link places the cursor (to edit it), ⌘-click opens it (notes). */
    openLinksWith?: "click" | "cmd";
    /** Text changed from outside (an agent added to the notes): only what changed is replaced,
     *  so the cursor stays where it was, rather than going to the end. */
    keepCursor?: boolean;
    ariaLabel?: string;
    spellcheck?: boolean;
  }
>(function MarkdownEditor(
  { value, onChange, onKeyDown, onPasteFiles, placeholder, disabled, focusKey, className, style, onOpenLink, openLinksWith = "click", keepCursor, ariaLabel = "Message", spellcheck = true },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [linkMenu, setLinkMenu] = useState<{ x: number; y: number; url: string } | null>(null);
  // Latest callbacks, read by the editor's handlers (set up once).
  const cb = useRef({ onChange, onKeyDown, onPasteFiles, onOpenLink });
  cb.current = { onChange, onKeyDown, onPasteFiles, onOpenLink };
  const placeholderSlot = useRef(new Compartment());
  const editableSlot = useRef(new Compartment());

  const targetOf = (v: EditorView): EditorTarget => {
    const r = v.state.selection.main;
    return {
      value: v.state.doc.toString(),
      selectionStart: r.from,
      selectionEnd: r.to,
      replace: (start, end, text, selStart, selEnd) => {
        v.dispatch({ changes: { from: start, to: end, insert: text }, selection: EditorSelection.single(selStart, selEnd), userEvent: "input" });
        v.focus();
      },
      newline: () => {
        v.dispatch(v.state.replaceSelection("\n"), { scrollIntoView: true, userEvent: "input" });
      },
    };
  };

  const byCmd = openLinksWith === "cmd";
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          // The box's own keys (send, the "/" menu, formatting) before CodeMirror's.
          Prec.highest(
            EditorView.domEventHandlers({
              keydown: (e, v) => cb.current.onKeyDown?.(e, targetOf(v)) ?? false,
              // A click on a link opens it, unless it ended a selection (a drag across it).
              click: (e) => {
                const url = urlAt(e);
                if (!url || !cb.current.onOpenLink || e.button !== 0 || e.shiftKey || e.altKey) return false;
                if (byCmd && !e.metaKey) return false;
                if (!(window.getSelection()?.isCollapsed ?? true)) return false;
                e.preventDefault();
                cb.current.onOpenLink(url, { background: !byCmd && e.metaKey });
                return true;
              },
              contextmenu: (e) => {
                const url = urlAt(e);
                if (!url || !cb.current.onOpenLink) return false;
                e.preventDefault();
                setLinkMenu({ x: e.clientX, y: e.clientY, url });
                return true;
              },
              paste: (e, v) => {
                if (!e.clipboardData?.files.length || !cb.current.onPasteFiles) return false;
                e.preventDefault();
                const r = v.state.selection.main;
                cb.current.onPasteFiles(e.clipboardData.files, { start: r.from, end: r.to });
                return true;
              },
            }),
          ),
          history(),
          keymap.of([...historyKeymap, ...defaultKeymap]),
          markdown({ base: markdownLanguage }),
          livePreview,
          urlMarks(byCmd ? "⌘-click to open · right-click for more" : "Click to open · right-click for more"),
          EditorView.lineWrapping,
          theme,
          placeholderSlot.current.of(cmPlaceholder(placeholder)),
          editableSlot.current.of(EditorView.editable.of(!disabled)),
          EditorView.contentAttributes.of({ "aria-label": ariaLabel, spellcheck: String(spellcheck), autocorrect: spellcheck ? "on" : "off" }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A chat opened in the box (a new task, ⌘T, a task picked in the sidebar): ready to type,
  // unless you're already typing somewhere else (another box, a terminal) or a dialog is open.
  useEffect(() => {
    if (focusKey == null) return;
    const id = requestAnimationFrame(() => {
      const v = view.current;
      const a = document.activeElement;
      const typing = a?.matches("input, textarea, select, [contenteditable=''], [contenteditable='true']");
      if (v && !typing && !a?.closest(".xterm") && !document.querySelector("[role=dialog], [role=alertdialog]")) v.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [focusKey]);

  // Text changed from outside (sent and cleared, a command picked, a file tag added).
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const now = v.state.doc.toString();
    if (now === value) return;
    if (keepCursor) {
      // Just the part that differs: the cursor (and anything you're doing) is mapped past it.
      let start = 0;
      while (start < now.length && start < value.length && now[start] === value[start]) start++;
      let end = 0;
      while (end < now.length - start && end < value.length - start && now[now.length - 1 - end] === value[value.length - 1 - end]) end++;
      // Not yours to undo: ⌘Z takes back your own typing, not an agent's addition.
      v.dispatch({ changes: { from: start, to: now.length - end, insert: value.slice(start, value.length - end) }, annotations: Transaction.addToHistory.of(false) });
    } else {
      v.dispatch({ changes: { from: 0, to: now.length, insert: value }, selection: { anchor: value.length } });
    }
  }, [value]);
  useEffect(() => {
    view.current?.dispatch({ effects: placeholderSlot.current.reconfigure(cmPlaceholder(placeholder)) });
  }, [placeholder]);
  useEffect(() => {
    view.current?.dispatch({ effects: editableSlot.current.reconfigure(EditorView.editable.of(!disabled)) });
  }, [disabled]);

  // ⌘-click links: holding ⌘ shows them as clickable.
  useEffect(() => {
    if (!byCmd) return;
    const set = (on: boolean) => host.current?.classList.toggle("cmd-held", on);
    const sync = (e: KeyboardEvent) => set(e.metaKey);
    const off = () => set(false);
    window.addEventListener("keydown", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("blur", off);
    };
  }, [byCmd]);

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    target: () => (view.current ? targetOf(view.current) : null),
  }));

  return (
    <>
      <div ref={host} data-find-skip className={cn("md-input min-w-0", className, onOpenLink && "md-input-links", byCmd && "md-input-cmd")} style={style} />
      {linkMenu && onOpenLink && <LinkMenu {...linkMenu} onOpen={onOpenLink} onClose={() => setLinkMenu(null)} />}
    </>
  );
});
