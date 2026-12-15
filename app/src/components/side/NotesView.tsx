import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Link2, Loader2 } from "lucide-react";
import { CopyButton } from "@/components/chat/CopyButton";
import { useCopyFeedback } from "@/components/chat/CopyFeedback";
import { MarkdownEditor } from "@/components/chat/MarkdownEditor";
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

  // Every link in the notes, once each, for the list under them.
  const unique = useMemo(() => [...new Set((text ?? "").split("\n").flatMap((line) => findLinks(line).map((l) => l.url)))], [text]);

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
            {/* Markdown shown as you type it (headings, bold, code, lists), as in the message box;
                the file stays plain Markdown, which agents read and add to. */}
            <MarkdownEditor
              value={text}
              onChange={setText}
              keepCursor
              openLinksWith="cmd"
              onOpenLink={openLink}
              ariaLabel="Notes"
              spellcheck={false}
              placeholder={
                "Anything worth keeping for this task:\n\n" +
                "- Links: the ticket, the staging site, a design\n" +
                "- Test logins\n" +
                "- Commands, decisions, things to check later\n\n" +
                "Agents in this task read these and add to them (ask them to). Saved as Markdown in the task's folder, " +
                "and deleted with the task."
              }
              className="md-input-fill notes-editor h-full text-[13px] leading-relaxed [&_.cm-content]:px-4! [&_.cm-content]:py-3!"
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
