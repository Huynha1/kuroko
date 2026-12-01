import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Link2, Loader2 } from "lucide-react";
import { CopyButton } from "@/components/chat/CopyButton";
import { useCopyFeedback } from "@/components/chat/CopyFeedback";
import { daemon, errorText } from "@/lib/daemon";
import { findLinks, useOpenLink } from "@/lib/links";
import { cn } from "@/lib/utils";

/** How often the notes are read again while showing (an agent may have added to them). */
const POLL_MS = 3000;

/**
 * Notes: the task's own notepad (NOTES.md in its folder). Links, test logins,
 * commands, anything worth keeping. Saves as you type; agents in the task read
 * it and add to it, and their additions show here. Deleted with the task.
 */
export function NotesView({ taskId, active }: { taskId: string; active: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const openLink = useOpenLink();
  const dirty = text !== null && text !== saved;

  // Read when shown, then every few seconds while nothing typed is waiting to save.
  const state = useRef({ dirty, saved });
  state.current = { dirty, saved };
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const read = () =>
      daemon
        .getTaskNotes(taskId)
        .then((n) => {
          if (cancelled || state.current.dirty || n === state.current.saved) return;
          setText(n);
          setSaved(n);
          setError(null);
        })
        .catch((err) => !cancelled && setError(errorText(err)));
    void read();
    const timer = setInterval(() => document.visibilityState === "visible" && void read(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, taskId]);

  // Saves a moment after you stop typing.
  useEffect(() => {
    if (!dirty || text === null) return;
    const value = text;
    const t = setTimeout(() => {
      setSaving(true);
      daemon
        .setTaskNotes(taskId, value)
        .then(() => {
          setSaved(value);
          setError(null);
        })
        .catch((err) => setError(errorText(err)))
        .finally(() => setSaving(false));
    }, 600);
    return () => clearTimeout(t);
  }, [text, dirty, taskId]);

  // Closing the tab (or the task) with something unsaved: save it anyway.
  const latest = useRef({ text, saved });
  latest.current = { text, saved };
  useEffect(
    () => () => {
      const { text: t, saved: s } = latest.current;
      if (t !== null && t !== s) void daemon.setTaskNotes(taskId, t).catch(() => {});
    },
    [taskId],
  );

  // Every link in the notes, where it is (to underline it and ⌘-click it), and once each for the list.
  const links = useMemo(() => {
    const out: { url: string; start: number; end: number }[] = [];
    let offset = 0;
    for (const line of (text ?? "").split("\n")) {
      for (const l of findLinks(line)) out.push({ url: l.url, start: offset + l.start, end: offset + l.end });
      offset += line.length + 1;
    }
    return out;
  }, [text]);
  const unique = [...new Set(links.map((l) => l.url))];

  // Holding ⌘ makes the links look clickable: brighter, and the one under the pointer
  // lit up with a hand cursor (the box is a textarea, so this is worked out by hand).
  const [cmd, setCmd] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const linkAt = useCallback((x: number, y: number): number | null => {
    for (const el of mirror.current?.querySelectorAll<HTMLElement>("[data-link]") ?? []) {
      for (const r of el.getClientRects()) {
        if (x >= r.left && x <= r.right && y >= r.top - 1 && y <= r.bottom + 1) return Number(el.dataset.link);
      }
    }
    return null;
  }, []);
  useEffect(() => {
    const sync = (e: KeyboardEvent | MouseEvent) => setCmd(e.metaKey);
    const off = () => setCmd(false);
    window.addEventListener("keydown", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("blur", off);
    };
  }, []);
  useEffect(() => {
    const p = pointer.current;
    setHover(cmd && p ? linkAt(p.x, p.y) : null);
  }, [cmd, linkAt, links]);
  const onMove = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    pointer.current = { x: e.clientX, y: e.clientY };
    if (e.metaKey !== cmd) setCmd(e.metaKey);
    setHover(e.metaKey ? linkAt(e.clientX, e.clientY) : null);
  };

  /** ⌘-click on a link in the text opens it (a plain click places the cursor, to edit). */
  const onClick = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    if (!e.metaKey) return;
    const at = e.currentTarget.selectionStart;
    const hit = links.find((l) => at >= l.start && at <= l.end);
    if (hit) {
      e.preventDefault();
      openLink(hit.url);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">Notes for this task · you and its agents can add to them</span>
        {error ? (
          <span className="shrink-0 text-red-400">{error}</span>
        ) : saving || dirty ? (
          <span className="flex shrink-0 items-center gap-1">
            <Loader2 className="size-3 animate-spin" /> Saving
          </span>
        ) : text !== null && saved ? (
          <span className="flex shrink-0 items-center gap-1 duration-200 animate-in fade-in-0">
            <Check className="size-3" /> Saved
          </span>
        ) : null}
      </div>
      {text === null ? (
        <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Loading…
        </div>
      ) : (
        <>
          <div className="relative min-h-0 flex-1">
            {/* Behind the text: the same text, invisible, with its links underlined. */}
            <div ref={mirror} aria-hidden className={cn(NOTE_TEXT, "pointer-events-none absolute inset-0 overflow-hidden text-transparent")}>
              {segments(text ?? "", links).map((seg, i) =>
                seg.link !== null ? (
                  <span
                    key={i}
                    data-link={seg.link}
                    className={cn(
                      "rounded-sm underline underline-offset-2 transition-colors duration-100",
                      cmd ? "decoration-sky-400 decoration-2" : "decoration-sky-400/70",
                      hover === seg.link && "bg-sky-500/20",
                    )}
                  >
                    {seg.text}
                  </span>
                ) : (
                  <Fragment key={i}>{seg.text}</Fragment>
                ),
              )}
              {"\n"}
            </div>
            <textarea
              ref={box}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onClick={onClick}
              onMouseMove={onMove}
              onMouseLeave={() => {
                pointer.current = null;
                setHover(null);
              }}
              onScroll={(e) => mirror.current && (mirror.current.scrollTop = e.currentTarget.scrollTop)}
              title={unique.length ? "⌘-click a link to open it" : undefined}
              spellCheck={false}
              placeholder={
                "Anything worth keeping for this task:\n\n" +
                "- Links: the ticket, the staging site, a design\n" +
                "- Test logins\n" +
                "- Commands, decisions, things to check later\n\n" +
                "Agents in this task read these and add to them (ask them to). Saved as plain text in the task's folder, " +
                "and deleted with the task."
              }
              className={cn(
                NOTE_TEXT,
                "relative h-full w-full resize-none bg-transparent outline-none placeholder:text-muted-foreground/60",
                hover !== null && "cursor-pointer",
              )}
            />
          </div>
          {unique.length > 0 && (
            <div className="max-h-[40%] shrink-0 overflow-y-auto overscroll-contain border-t py-1">
              <div className="px-3 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
                Links <span className="text-muted-foreground/60">· {unique.length}</span>
              </div>
              {unique.map((url) => (
                <NoteLink key={url} url={url} onOpen={() => openLink(url)} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The text box and the underline layer behind it must lay text out the same way. */
const NOTE_TEXT = "px-4 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words";

/** The text cut into plain runs and links. */
function segments(text: string, links: { start: number; end: number }[]): { text: string; link: number | null }[] {
  const out: { text: string; link: number | null }[] = [];
  let at = 0;
  links.forEach((l, i) => {
    if (l.start > at) out.push({ text: text.slice(at, l.start), link: null });
    out.push({ text: text.slice(l.start, l.end), link: i });
    at = l.end;
  });
  if (at < text.length) out.push({ text: text.slice(at), link: null });
  return out;
}

/** A link in the notes: click to open, with a copy button that shows what it took. */
function NoteLink({ url, onOpen }: { url: string; onOpen: () => void }) {
  const copy = useCopyFeedback();
  return (
    <div className="group/link flex items-center gap-1 pr-2 pl-3 hover:bg-muted/50">
      <button
        onClick={onOpen}
        title={`Open ${url}`}
        className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left text-xs text-sky-400 hover:underline"
      >
        <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
        <span className={cn("truncate rounded px-1 -mx-1", copy.edge)}>{url.replace(/^https?:\/\//, "")}</span>
      </button>
      <span {...copy.aimProps} className="flex shrink-0">
        <CopyButton text={url} label="Copy link" onCopied={copy.onCopied} className="opacity-50 transition-opacity group-hover/link:opacity-100" />
      </span>
    </div>
  );
}
