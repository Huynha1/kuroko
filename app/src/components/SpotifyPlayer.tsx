import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ListMusic, Maximize2, Minimize2, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { SpotifyIcon } from "@/components/SpotifyIcon";
import { stopSpotify } from "@/lib/sidePanel";
import { SPOTIFY_COLOURS, UP_NEXT_SECONDS, clock, positionOf, setSpotifySettings, spotifyControl, spotifySeek, useNowPlaying, useSpotifyQueue, useSpotifySettings, type NowPlaying, type QueueSong, type SpotifyColour } from "@/lib/spotify";
import { cn } from "@/lib/utils";

const EXPANDED_KEY = "kuroko.spotify.expanded";

/**
 * The sidebar's Spotify, above Settings and Usage: once something's playing, the track (cover,
 * name, artist, time) and play / pause, next, previous. Expanded, the cover fills the sidebar's
 * width with the buttons over it on hover. Clicking it opens Spotify's tab in the task you're in;
 * ✕ stops the music and closes Spotify (the button comes back).
 */
export function SpotifyPlayer({ onOpen }: { onOpen: () => void }) {
  const now = useNowPlaying();
  const settings = useSpotifySettings();
  const [expanded, setExpandedState] = useState(() => {
    try {
      return localStorage.getItem(EXPANDED_KEY) === "1";
    } catch {
      return false;
    }
  });
  // Growing and shrinking: the cover goes from its old size to the new one, the player's height
  // with it, and the words fade in. Measured before the change, played after it.
  const root = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLImageElement>(null);
  const from = useRef<{ height: number; cover: { x: number; y: number; w: number } } | null>(null);
  const measure = () => {
    if (!root.current || !cover.current) return null;
    const r = root.current.getBoundingClientRect();
    const c = cover.current.getBoundingClientRect();
    return { height: r.height, cover: { x: c.left - r.left, y: c.top - r.top, w: c.width } };
  };
  useLayoutEffect(() => {
    const was = from.current;
    from.current = null;
    const is = was && measure();
    if (!was || !is || !is.cover.w || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const how = { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
    root.current!.animate([{ height: `${was.height}px`, overflow: "hidden" }, { height: `${is.height}px`, overflow: "hidden" }], how);
    cover.current!.animate(
      [{ transformOrigin: "0 0", transform: `translate(${was.cover.x - is.cover.x}px, ${was.cover.y - is.cover.y}px) scale(${was.cover.w / is.cover.w})` }, { transformOrigin: "0 0", transform: "none" }],
      how,
    );
    root.current!.querySelectorAll("[data-words]").forEach((el) => el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { ...how, easing: "ease-out" }));
  }, [expanded]);
  const setExpanded = (v: boolean) => {
    from.current = measure();
    setExpandedState(v);
    try {
      localStorage.setItem(EXPANDED_KEY, v ? "1" : "0");
    } catch {
      // not remembered
    }
  };
  // The time moves on every second while playing (the page reports every few).
  const [, tick] = useState(0);
  // What's coming up: under the buttons when small (pushing the player up), over the cover when big.
  const [queueOpen, setQueueOpen] = useState(false);
  const queueShown = useLingering(queueOpen);
  const playing = !!now;
  useEffect(() => {
    if (!playing) setQueueOpen(false);
  }, [playing]);
  useEffect(() => {
    if (!now?.playing) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [now?.playing]);
  if (!settings.enabled || !now) return null;
  const art = settings.hideArt ? "" : now.art;
  const big = expanded && !!art;
  const stop = (e: React.MouseEvent) => {
    e.stopPropagation();
    stopSpotify();
  };
  const queueButton = <QueueButton open={queueOpen} onClick={() => setQueueOpen(!queueOpen)} />;
  const bigButtons = (
    <div className="flex justify-end gap-0.5">
      {queueButton}
      <Small title="Make it small" onClick={() => setExpanded(false)}>
        <Minimize2 className="size-3.5" />
      </Small>
      <Small title="Stop and close Spotify" onClick={stop}>
        <X className="size-3.5" />
      </Small>
    </div>
  );
  return (
    <div ref={root} style={{ "--player": SPOTIFY_COLOURS[settings.colour].css } as React.CSSProperties} className="shrink-0 border-t px-2 pt-2 pb-1.5 duration-200 animate-in fade-in-0">
      {big ? (
        <div className="group/art relative cursor-pointer overflow-hidden rounded-lg" onClick={onOpen} title={queueOpen ? undefined : "Open Spotify in this task's side panel"}>
          <img ref={cover} src={art} alt="" draggable={false} className="aspect-square w-full rounded-lg object-cover" />
          {/* On hover: the buttons over the cover. */}
          <div className={cn("absolute inset-0 flex flex-col justify-between bg-black/45 p-1.5 opacity-0 transition-opacity duration-150", !queueOpen && "group-hover/art:opacity-100")}>
            {bigButtons}
            <Controls now={now} large />
            <span />
          </div>
          {/* The queue covers it all, the cover showing through; the buttons stay along its top. */}
          {queueShown && (
            <div
              className={cn(
                "dark absolute inset-0 flex cursor-default flex-col bg-black/70 text-white backdrop-blur-[3px] duration-200",
                queueOpen ? "animate-in fade-in-0 slide-in-from-bottom-3" : "pointer-events-none fill-mode-forwards animate-out fade-out-0 slide-out-to-bottom-3",
              )}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex shrink-0 items-center justify-between p-1.5">
                <Controls now={now} />
                {bigButtons}
              </div>
              <QueueList className="min-h-0 flex-1" />
            </div>
          )}
        </div>
      ) : (
        <div className="group/player flex cursor-pointer items-center gap-2" onClick={onOpen} title="Open Spotify in this task's side panel">
          {art ? (
            <img ref={cover} src={art} alt="" draggable={false} className="relative z-10 size-13 shrink-0 rounded-md object-cover" />
          ) : settings.hideArt ? null : (
            // A track with no cover of its own (hidden in Settings: nothing at all).
            <span className="flex size-13 shrink-0 items-center justify-center rounded-md bg-muted">
              <SpotifyIcon className="size-6" />
            </span>
          )}
          <div data-words className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1 truncate text-sm font-medium" title={now.title}>
                {now.title}
              </div>
              {/* On the title's line only: the one below (artist, or what's next) gets the full width. */}
              <div className="-my-1 flex shrink-0 items-center opacity-60 transition-opacity group-hover/player:opacity-100">
                {art && (
                  <Small title="Make it big: the cover fills the sidebar" onClick={() => setExpanded(true)}>
                    <Maximize2 className="size-3" />
                  </Small>
                )}
                <Small title="Stop and close Spotify" onClick={stop}>
                  <X className="size-3.5" />
                </Small>
              </div>
            </div>
            <Byline now={now} upNext={settings.upNext} />
          </div>
        </div>
      )}
      {big && (
        <div data-words className="mt-1.5 min-w-0 cursor-pointer px-0.5" onClick={onOpen}>
          <div className="truncate text-sm font-medium" title={now.title}>
            {now.title}
          </div>
          <Byline now={now} upNext={settings.upNext} />
        </div>
      )}
      {/* A new track starts its bar afresh (and ends a drag on the last one's). */}
      <Progress key={`${now.title}:${now.artist}`} now={now} />
      {!big && (
        <div className="relative">
          <Controls now={now} />
          <div data-words className="absolute inset-y-0 right-0 flex items-center">
            {queueButton}
          </div>
        </div>
      )}
      {!big && (
        <Unfold open={queueOpen}>{queueShown && <QueueList className="mt-1.5 max-h-[min(18rem,40vh)] border-t" />}</Unfold>
      )}
    </div>
  );
}

/** Under the track's name: its artist, and as it ends, what's next (in the same place, so nothing moves). */
function Byline({ now, upNext }: { now: NowPlaying; upNext: boolean }) {
  // Not on something shorter than a minute, where it'd show for much of it.
  const ending = upNext && !!now.next && now.duration >= 60 && now.duration - positionOf(now) <= UP_NEXT_SECONDS;
  const next = now.next ? [now.next.title, now.next.artist].filter(Boolean).join(" · ") : "";
  return (
    <div key={ending ? "next" : "artist"} className="truncate text-xs text-muted-foreground duration-500 animate-in fade-in-0" title={ending ? `Up next: ${next}` : now.artist}>
      {ending ? (
        <>
          <span className="font-medium text-(--player)">Up next</span> {next}
        </>
      ) : (
        now.artist
      )}
    </div>
  );
}

/** The time and the track's bar: click or drag along it to jump (← → by 5 seconds). */
function Progress({ now }: { now: NowPlaying }) {
  const bar = useRef<HTMLDivElement>(null);
  /** Where it's being dragged to, in seconds: Spotify jumps on letting go. */
  const [drag, setDrag] = useState<number | null>(null);
  const at = drag ?? positionOf(now);
  const pct = now.duration > 0 ? (at / now.duration) * 100 : 0;
  // It glides with the song, but goes straight to where it's dragged or jumps.
  const before = useRef(at);
  const glides = drag == null && Math.abs(at - before.current) < 2;
  useEffect(() => {
    before.current = at;
  });
  const can = now.canSeek && now.duration > 0;
  const under = (e: React.PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * now.duration;
  };
  return (
    <div data-words className="mt-1.5 flex items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground tabular-nums">
      <span className={cn("min-w-7", drag != null && "text-foreground")}>{clock(at)}</span>
      {/* Taller than it looks, so it's easy to grab. */}
      <div
        ref={bar}
        role="slider"
        aria-label="Position in the song"
        aria-valuemin={0}
        aria-valuemax={Math.round(now.duration)}
        aria-valuenow={Math.round(at)}
        aria-valuetext={clock(at)}
        aria-disabled={!can}
        tabIndex={can ? 0 : -1}
        onPointerDown={(e) => {
          if (!can || e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(under(e));
        }}
        onPointerMove={(e) => drag != null && setDrag(under(e))}
        onPointerUp={(e) => {
          if (drag == null) return;
          setDrag(null);
          spotifySeek(under(e));
        }}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={(e) => {
          if (!can || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          e.preventDefault();
          spotifySeek(positionOf(now) + (e.key === "ArrowLeft" ? -5 : 5));
        }}
        className={cn("group/bar relative -my-1.5 flex h-4 min-w-0 flex-1 touch-none items-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ring", can && "cursor-pointer")}
      >
        <div className={cn("h-1 w-full overflow-hidden rounded-full bg-muted transition-[height]", can && "group-hover/bar:h-1.5", drag != null && "h-1.5")}>
          <div className={cn("h-full rounded-full bg-(--player)", glides && "transition-[width] duration-1000 ease-linear")} style={{ width: `${pct}%` }} />
        </div>
        {can && (
          <span
            className={cn("pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow group-hover/bar:opacity-100 group-focus-visible/bar:opacity-100", drag != null && "opacity-100", glides && "transition-[left] duration-1000 ease-linear")}
            style={{ left: `${pct}%` }}
          />
        )}
      </div>
      <span className="min-w-7 text-right">{now.duration > 0 ? clock(now.duration) : "–:––"}</span>
    </div>
  );
}

function Controls({ now, large = false }: { now: NowPlaying; large?: boolean }) {
  const icon = large ? "size-5" : "size-3.5";
  const go = (action: Parameters<typeof spotifyControl>[0]) => (e: React.MouseEvent) => {
    e.stopPropagation();
    spotifyControl(action);
  };
  return (
    <div data-words={large ? undefined : ""} className={cn("flex items-center justify-center", large ? "gap-4" : "mt-1 gap-3")}>
      <button onClick={go("previoustrack")} title="Previous" className={cn("rounded-full p-1 transition-colors", large ? "text-white hover:bg-white/15" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
        <SkipBack className={cn(icon, "fill-current")} />
      </button>
      <button
        onClick={go("toggle")}
        title={now.playing ? "Pause" : "Play"}
        className={cn("flex items-center justify-center rounded-full transition duration-150 active:scale-90", large ? "size-12 bg-black/40 text-white ring-1 ring-white/25 backdrop-blur-md hover:bg-black/55 hover:ring-white/40" : "size-8 text-foreground hover:bg-muted")}
      >
        {now.playing ? <Pause className={cn(large ? "size-5" : "size-4.5", "fill-current")} /> : <Play className={cn(large ? "size-5" : "size-4.5", "translate-x-px fill-current")} />}
      </button>
      <button onClick={go("nexttrack")} title="Next" className={cn("rounded-full p-1 transition-colors", large ? "text-white hover:bg-white/15" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
        <SkipForward className={cn(icon, "fill-current")} />
      </button>
    </div>
  );
}

const QUEUE_MS = 280;

/** True while open, and for the closing animation after it. */
function useLingering(open: boolean): boolean {
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) return setShown(true);
    const t = setTimeout(() => setShown(false), QUEUE_MS);
    return () => clearTimeout(t);
  }, [open]);
  return open || shown;
}

/** Opens and closes by its height, and follows its contents' (the queue arriving, a song leaving it). */
function Unfold({ open, children }: { open: boolean; children: React.ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  // Already open when it appears (the player just made small): its full height at once.
  const [height, setHeight] = useState<number | "auto">(open ? "auto" : 0);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!open || !el) return setHeight(0);
    const fit = () => setHeight(el.offsetHeight);
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open]);
  return (
    <div className="overflow-hidden transition-[height] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" style={{ height, transitionDuration: `${QUEUE_MS}ms` }}>
      {/* flow-root: its contents' margin counts towards its height. */}
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </div>
  );
}

function QueueButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      title={open ? "Hide the queue" : "Queue"}
      aria-label="Queue"
      aria-expanded={open}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn("flex size-6 items-center justify-center rounded transition-colors hover:bg-muted hover:text-foreground", open ? "text-(--player)" : "text-muted-foreground")}
    >
      <ListMusic className="size-3.5" />
    </button>
  );
}

/** What's coming up, to look at only (changing it is done on Spotify's page). As wide as the player. */
function QueueList({ className }: { className?: string }) {
  const queue = useSpotifyQueue();
  const { hideArt } = useSpotifySettings();
  const empty = queue && !queue.queued.length && !queue.next.length;
  if (!queue || empty) {
    return <p className={cn("p-4 text-center text-xs text-muted-foreground", className)}>{queue === undefined ? "Reading the queue…" : empty ? "Nothing's coming up." : "Spotify's page isn't sharing its queue right now."}</p>;
  }
  const section = (heading: string, songs: QueueSong[]) =>
    songs.length > 0 && (
      <div>
        <div className="truncate px-1.5 pt-2 pb-1 text-xs font-medium text-muted-foreground" title={heading}>
          {heading}
        </div>
        {songs.map((s, i) => (
          <div key={i} className="flex items-center gap-2 px-1.5 py-1">
            {!hideArt &&
              (s.art ? (
                <img src={s.art} alt="" draggable={false} loading="lazy" className="size-8 shrink-0 rounded object-cover" />
              ) : (
                <span className="flex size-8 shrink-0 items-center justify-center rounded bg-muted">
                  <SpotifyIcon className="size-4" />
                </span>
              ))}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px]" title={s.title}>
                {s.title}
              </div>
              <div className="truncate text-xs text-muted-foreground" title={s.artist}>
                {s.artist}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  return (
    <div className={cn("overflow-y-auto overscroll-contain pb-1", className)}>
      {section("Your queue", queue.queued)}
      {section(queue.from ? `Next from ${queue.from}` : "Next up", queue.next)}
    </div>
  );
}

function Small({ title, onClick, children }: { title: string; onClick: (e: React.MouseEvent) => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}

/** Settings → Spotify: offer Spotify at all, and the player's cover art. */
export function SpotifySection() {
  const s = useSpotifySettings();
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Spotify plays in a side panel tab, the same one in every task, and keeps playing while you work. Sign in there once. The sidebar
        shows what's playing, with play, pause, next and previous. Links to other sites open in a normal tab beside it.
      </p>
      <Toggle
        label="Spotify in Kuroko"
        hint="The Spotify button and player in the sidebar, and Spotify in the side panel's + menu. Turning it off stops any music and closes Spotify."
        on={s.enabled}
        onChange={(on) => {
          if (!on) stopSpotify();
          setSpotifySettings({ enabled: on });
        }}
      />
      <Toggle label="Hide the cover art" hint="The player shows just the track, artist and buttons." on={s.hideArt} disabled={!s.enabled} onChange={(on) => setSpotifySettings({ hideArt: on })} />
      <Toggle label="Show what's up next" hint="For a song's last 15 seconds, the player shows the next one in place of the artist." on={s.upNext} disabled={!s.enabled} onChange={(on) => setSpotifySettings({ upNext: on })} />
      <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border px-3 py-2.5", !s.enabled && "opacity-50")}>
        <div className="min-w-0">
          <div className="text-sm">Player colour</div>
          <div className="mt-0.5 text-xs text-muted-foreground">The song's bar, "Up next", and the queue button while it's open.</div>
        </div>
        <div role="radiogroup" aria-label="Player colour" className="flex flex-wrap gap-1">
          {(Object.keys(SPOTIFY_COLOURS) as SpotifyColour[]).map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={s.colour === c}
              disabled={!s.enabled}
              onClick={() => setSpotifySettings({ colour: c })}
              className={cn("flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors", s.colour === c ? "border-foreground/40 bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}
            >
              <span className="size-3 rounded-full" style={{ background: SPOTIFY_COLOURS[c].css }} />
              {SPOTIFY_COLOURS[c].name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Toggle({ label, hint, on, onChange, disabled = false }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 rounded-lg border px-3 py-2.5", disabled && "opacity-50")}>
      <div className="min-w-0">
        <div className="text-sm">{label}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>
      </div>
      <button
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={cn("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", on ? "bg-sky-500" : "bg-muted")}
      >
        <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform", on && "translate-x-4")} />
      </button>
    </div>
  );
}
