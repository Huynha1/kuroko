import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { SpotifyIcon } from "@/components/SpotifyIcon";
import { stopSpotify } from "@/lib/sidePanel";
import { UP_NEXT_SECONDS, clock, positionOf, setSpotifySettings, spotifyControl, useNowPlaying, useSpotifySettings, type NowPlaying } from "@/lib/spotify";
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
  return (
    <div ref={root} className="shrink-0 border-t px-2 pt-2 pb-1.5 duration-200 animate-in fade-in-0">
      {big ? (
        <div className="group/art relative cursor-pointer overflow-hidden rounded-lg" onClick={onOpen} title="Open Spotify in this task's side panel">
          <img ref={cover} src={art} alt="" draggable={false} className="aspect-square w-full rounded-lg object-cover" />
          {/* On hover: the buttons over the cover. */}
          <div className="absolute inset-0 flex flex-col justify-between bg-black/45 p-1.5 opacity-0 transition-opacity duration-150 group-hover/art:opacity-100">
            <div className="flex justify-end gap-0.5">
              <Small title="Make it small" onClick={() => setExpanded(false)}>
                <Minimize2 className="size-3.5" />
              </Small>
              <Small title="Stop and close Spotify" onClick={stop}>
                <X className="size-3.5" />
              </Small>
            </div>
            <Controls now={now} large />
            <span />
          </div>
        </div>
      ) : (
        <div className="group/player flex cursor-pointer items-center gap-2" onClick={onOpen} title="Open Spotify in this task's side panel">
          {art ? (
            <img ref={cover} src={art} alt="" draggable={false} className="relative z-10 size-10 shrink-0 rounded object-cover" />
          ) : settings.hideArt ? null : (
            // A track with no cover of its own (hidden in Settings: nothing at all).
            <span className="flex size-10 shrink-0 items-center justify-center rounded bg-muted">
              <SpotifyIcon className="size-5" />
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
      <Progress now={now} />
      {!big && <Controls now={now} />}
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
          <span className="font-medium text-[#1DB954]">Up next</span> {next}
        </>
      ) : (
        now.artist
      )}
    </div>
  );
}

function Progress({ now }: { now: NowPlaying }) {
  const at = positionOf(now);
  const pct = now.duration > 0 ? (at / now.duration) * 100 : 0;
  return (
    <div data-words className="mt-1.5 flex items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground tabular-nums">
      <span className="min-w-7">{clock(at)}</span>
      <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        {/* A new track starts its bar afresh, rather than sliding back from the last one's end. */}
        <div key={`${now.title}:${now.artist}`} className="h-full rounded-full bg-[#1DB954] transition-[width] duration-1000 ease-linear" style={{ width: `${pct}%` }} />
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
