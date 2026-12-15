import { withoutTerminalReplies } from "@/lib/terminalReplies";
import { FindBar, useFindRequest, type FindEngine } from "@/components/FindBar";
import { useEffect, useRef } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { daemon, errorText } from "@/lib/daemon";
import { findLinks, useOpenLink } from "@/lib/links";
import { perfLog, since } from "@/lib/perfLog";

type PtyEvent = { kind: "data"; data: string } | { kind: "exit" };

const THEME = {
  background: "#09090b",
  foreground: "#e4e4e7",
  cursor: "#e4e4e7",
  selectionBackground: "#3f3f46",
  black: "#18181b",
  brightBlack: "#52525b",
};

/**
 * A terminal tab: xterm.js attached to one of the task's tmux sessions through
 * a PTY in the Rust backend. Unmounting only detaches; the shell keeps running.
 */
/** The terminal's font size at 100% zoom. */
const FONT_SIZE = 12;

export function TerminalView({ taskId, session, zoom = 1 }: { taskId: string; session: string; zoom?: number }) {
  // ⌘F: tmux's own search through the whole scrollback (it highlights the matches and
  // scrolls there itself; it can't say how many there are).
  const [findOpen, closeFind, findNonce] = useFindRequest(`term:${taskId}:${session}`);
  const findEngine: FindEngine = {
    search: (q) => void daemon.terminalFind(taskId, session, "find", q).catch(() => {}),
    next: () => void daemon.terminalFind(taskId, session, "next").catch(() => {}),
    prev: () => void daemon.terminalFind(taskId, session, "prev").catch(() => {}),
    clear: () => void daemon.terminalFind(taskId, session, "end").catch(() => {}),
    count: null,
    index: null,
  };
  const containerRef = useRef<HTMLDivElement>(null);
  // Set once the terminal exists: changes the font size and refits (⌘+ / ⌘−).
  const applyZoom = useRef<((z: number) => void) | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const openLink = useOpenLink();
  const openLinkRef = useRef(openLink);
  openLinkRef.current = openLink;
  useEffect(() => applyZoom.current?.(zoom), [zoom]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Timings for the first 20 s of this terminal, logged once (numbers only, never what it shows).
    const stats = newTermStats();

    const term = new Terminal({
      fontFamily: '"SF Mono", Menlo, Monaco, monospace',
      fontSize: Math.round(FONT_SIZE * zoomRef.current),
      lineHeight: 1.15,
      cursorBlink: true,
      theme: THEME,
      // tmux keeps the scrollback (mouse wheel scrolls it), so xterm doesn't need its own.
      scrollback: 0,
      macOptionIsMeta: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Links: ⌘-click opens one (like iTerm and VS Code); a plain click stays free for
    // selecting text and for programs that use the mouse. Holding ⌘ underlines them.
    const links = watchLinks(term, (url) => openLinkRef.current(url));
    term.open(container);
    safeFit(fit, container);
    stats.mark("opened");

    applyZoom.current = (z) => {
      term.options.fontSize = Math.round(FONT_SIZE * z);
      sync();
    };

    let ptyId: number | null = null;
    let disposed = false;
    let sent = "";

    /** Refits xterm to its box and tells the PTY (so tmux) whenever the size changed. */
    const sync = () => {
      if (!safeFit(fit, container) || ptyId === null) return;
      const size = `${term.cols}x${term.rows}`;
      if (size === sent) return;
      sent = size;
      stats.resizes++;
      void invoke("pty_resize", { id: ptyId, cols: term.cols, rows: term.rows });
    };

    (async () => {
      try {
        const argv = await daemon.attachTerminal(taskId, session);
        stats.mark("attach answered");
        if (disposed) return;
        const channel = new Channel<PtyEvent>();
        channel.onmessage = (e) => {
          if (e.kind === "data") stats.write(term, e.data);
          else term.write("\r\n\x1b[2m[terminal detached]\x1b[0m\r\n");
        };
        const id = await invoke<number>("pty_open", { argv, cols: term.cols, rows: term.rows, onEvent: channel });
        if (disposed) {
          void invoke("pty_close", { id });
          return;
        }
        ptyId = id;
        stats.mark(`pty open ${term.cols}x${term.rows}`);
        sent = `${term.cols}x${term.rows}`;
        // The pane may have changed size while we were attaching; resizes before
        // this point had no PTY to go to, so send the current size now.
        sync();
        // Take focus only if nothing else has it (e.g. not while renaming the task).
        const active = document.activeElement;
        if (!active || active === document.body) term.focus();
      } catch (err) {
        term.write(`\x1b[31mCouldn't open terminal: ${errorText(err)}\x1b[0m\r\n`);
      }
    })();

    const write = (data: string) => {
      // Not xterm's answers to tmux's questions on attach: late, tmux types them into the pane.
      const keys = withoutTerminalReplies(data);
      if (ptyId !== null && keys) void invoke("pty_write", { id: ptyId, data: keys });
    };
    const input = term.onData(write);
    // Mac text keys, as in Terminal and iTerm: xterm sends nothing for ⌘ keys, and ⌥ arrows
    // as codes shells don't read as word moves.
    term.attachCustomKeyEventHandler((e) => {
      const seq = macTextKey(e);
      if (seq === undefined) return true;
      if (e.type === "keydown") {
        e.preventDefault();
        write(seq);
      }
      return false;
    });

    // Refit when the tab is resized, shown or split. Wait a frame so the layout
    // has settled (collapsing or expanding a pane resizes it in steps).
    let frame = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      // While the sidebar slides, wait for the end instead of resizing tmux every frame.
      if (document.documentElement.classList.contains("sidebar-animating")) settle = setTimeout(sync, 280);
      // Otherwise once the size has held for a moment: collapsing or expanding a pane
      // passes through tiny heights, and fitting tmux to one of those loses its screen.
      else settle = setTimeout(() => (frame = requestAnimationFrame(sync)), 90);
    });
    observer.observe(container);

    const report = setTimeout(() => stats.report(term), 20_000);

    return () => {
      clearTimeout(report);
      stats.report(term);
      disposed = true;
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      observer.disconnect();
      input.dispose();
      links.dispose();
      if (ptyId !== null) void invoke("pty_close", { id: ptyId });
      applyZoom.current = null;
      term.dispose();
    };
  }, [taskId, session]);

  // Padding lives on the wrapper: xterm's fit addon measures the element it's
  // mounted in, and padding there would make it fit one row (and column) too many.
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#09090b] p-1.5">
      {findOpen && (
        <FindBar
          engine={findEngine}
          onClose={closeFind}
          nonce={findNonce}
          placeholder="Find in this terminal"
          note="↩ older · ⇧↩ newer · searches all its history"
          className="absolute top-2 right-3"
        />
      )}
      <div ref={containerRef} className="h-full w-full overflow-hidden" />
    </div>
  );
}

/**
 * What a Mac text-editing key sends to the shell (readline and zsh's emacs keys, which
 * Claude Code reads too), or undefined to leave the key to xterm.
 * ⌘←/⌘→ line start/end, ⌘⌫ delete to line start, ⌥←/⌥→ word back/forward, ⌥⌫ delete word.
 */
function macTextKey(e: KeyboardEvent): string | undefined {
  if (e.ctrlKey || e.shiftKey) return undefined;
  if (e.metaKey && !e.altKey) {
    if (e.key === "ArrowLeft") return "\x01";
    if (e.key === "ArrowRight") return "\x05";
    if (e.key === "Backspace") return "\x15";
  }
  if (e.altKey && !e.metaKey) {
    if (e.key === "ArrowLeft") return "\x1bb";
    if (e.key === "ArrowRight") return "\x1bf";
    if (e.key === "Backspace") return "\x17";
  }
  return undefined;
}

/**
 * Fit only to a usable size. A hidden tab has zero size, and a collapsed pane a
 * sliver (under 20px): fitting to either shrinks tmux to nothing, and it only
 * redraws that much when the pane opens again. A short pane still fits, down to
 * 2 rows, so its text moves up rather than being cut off at the bottom (panes
 * passing through small sizes while collapsing are skipped by the resize wait).
 */
function safeFit(fit: FitAddon, el: HTMLElement): boolean {
  if (el.clientWidth < 20 || el.clientHeight < 20) return false;
  const dims = fit.proposeDimensions();
  if (!dims || dims.rows < 2 || dims.cols < 20) return false;
  fit.fit();
  return true;
}

/** Web links in the terminal (and bare localhost:PORT): underlined only while ⌘ is held, opened by ⌘-click. */
function watchLinks(term: Terminal, open: (url: string) => void): { dispose: () => void } {
  let meta = false;
  // The links under the mouse right now: their decorations follow ⌘ as it's pressed and released.
  let shown: ILink[] = [];
  const decorate = () => {
    for (const l of shown) l.decorations = { underline: meta, pointerCursor: meta };
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey === meta) return;
    meta = e.metaKey;
    decorate();
  };
  const onBlur = () => {
    meta = false;
    decorate();
  };
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keyup", onKey, true);
  window.addEventListener("blur", onBlur);
  const provider = term.registerLinkProvider({
    provideLinks(y, callback) {
      const line = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
      const found: ILink[] = findLinks(line).map(({ url, start, end }) => ({
        range: { start: { x: start + 1, y }, end: { x: end, y } },
        text: url,
        decorations: { underline: meta, pointerCursor: meta },
        activate: (e) => {
          if (e.metaKey) open(url);
        },
        hover: (e) => {
          meta = e.metaKey;
          decorate();
        },
      }));
      shown = found;
      callback(found.length ? found : undefined);
    },
  });
  return {
    dispose() {
      provider.dispose();
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("blur", onBlur);
    },
  };
}

/**
 * What a terminal did in its first 20 s, for finding a slow one: when each step of opening it
 * finished, how much output came and how long xterm took over it, and the longest the page was
 * held up meanwhile. Numbers only.
 */
function newTermStats() {
  const t0 = performance.now();
  const marks: string[] = [];
  let messages = 0;
  let bytes = 0;
  let biggest = 0;
  let slowestWrite = 0;
  let done = false;
  // How late a 100 ms timer ran: the page's longest hold-up while this terminal opened.
  let longestLate = 0;
  let lastTick = t0;
  const timer = setInterval(() => {
    const now = performance.now();
    longestLate = Math.max(longestLate, now - lastTick - 100);
    lastTick = now;
  }, 100);
  return {
    resizes: 0,
    mark(step: string) {
      if (!done) marks.push(`${step} at ${since(t0)}`);
    },
    write(term: Terminal, data: string) {
      if (done) return term.write(data);
      messages++;
      bytes += data.length;
      biggest = Math.max(biggest, data.length);
      const at = performance.now();
      term.write(data, () => (slowestWrite = Math.max(slowestWrite, performance.now() - at)));
    },
    report(term: Terminal) {
      if (done) return;
      done = true;
      clearInterval(timer);
      perfLog(
        `terminal: ${marks.join(", ")} ms; ${term.cols}x${term.rows}, ${this.resizes} resizes; ` +
          `output ${messages} pieces, ${bytes} chars (biggest ${biggest}), slowest written in ${Math.round(slowestWrite)} ms; ` +
          `page held up ${Math.round(Math.max(0, longestLate))} ms at most; reported at ${since(t0)} ms`,
      );
    },
  };
}
