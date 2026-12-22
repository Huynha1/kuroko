import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { daysText, paceOf, paceText, portkeyWindowMs, resetText, runsOutText } from "@/lib/pace";
import { setPortkeyPaceDays, usePortkeyPaceDays } from "@/lib/paceDays";
import { daemon, errorText } from "@/lib/daemon";
import { budgetColor, periodWord, usePlanLimits, usePortkeyBudget } from "@/lib/statusLine";
import { smoothArea, smoothPath } from "@/lib/smoothPath";
import { spendByDay, spendDayLabel } from "@/lib/portkeyDays";
import { cn } from "@/lib/utils";
import type { ModelPrice, PortkeyBudget, UsageRange, UsageStats, UsageTotals } from "@/types";

const RANGES: { id: UsageRange; label: string }[] = [
  { id: "day", label: "Today" },
  { id: "week", label: "7 days" },
  { id: "month", label: "30 days" },
  { id: "quarter", label: "90 days" },
  { id: "all", label: "All time" },
];

type Metric = "cost" | "tokens";

// The bars are split by model family, each always the same colour; versions are in
// the tooltip and the table. Opus is Claude's own orange; the others are lighter and
// darker shades of it (a one-hue ramp, checked for clearly separate steps on the dark
// surface), with gaps between stacked parts and a legend so colour isn't all there is.
const FAMILIES = ["Opus", "Sonnet", "Haiku", "Fable", "Mythos", "Other"] as const;
type Family = (typeof FAMILIES)[number];
const FAMILY_COLOR: Record<Family, string> = {
  Opus: "#d97757",
  Sonnet: "#eb9a77",
  Haiku: "#f7c4ab",
  Fable: "#b5583a",
  Mythos: "#8f4128",
  Other: "#8b8b8b",
};
const familyOf = (model: string): Family => (FAMILIES.find((f) => model.startsWith(`${f} `)) as Family | undefined) ?? "Other";

const tokensOf = (t: UsageTotals) => t.input + t.output + t.cacheRead + t.cacheWrite;
const valueOf = (t: UsageTotals, m: Metric) => (m === "cost" ? t.cost : tokensOf(t));

/** US$1,234 / US$12.34 / US$0.42 / <US$0.01: prices are Anthropic's, in US dollars. */
export function formatCost(d: number): string {
  if (d === 0) return "US$0";
  if (d < 0.01) return "<US$0.01";
  if (d >= 1000) return `US$${Math.round(d).toLocaleString()}`;
  return `US$${d.toFixed(2)}`;
}

/** 4.5B / 12.3M / 45.1k / 312. */
export function formatTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
  return String(Math.round(n));
}

const formatValue = (v: number, m: Metric) => (m === "cost" ? formatCost(v) : formatTokens(v));

/**
 * The last figures read for each range, so Usage opens already filled in (and doesn't
 * jump from a loading line to its full height) while it reads them again.
 */
const LAST = new Map<UsageRange, UsageStats>();

/**
 * Settings → Usage: Claude Code's use on this Mac (Kuroko's chats and the terminal),
 * read from its transcripts: cost (estimated at list prices) and tokens over time, per
 * model and per project; and the plan's limits.
 */
export function UsageSection() {
  const [range, setRange] = useState<UsageRange>(() => {
    try {
      const r = localStorage.getItem("usage.range");
      return RANGES.some((x) => x.id === r) ? (r as UsageRange) : "week";
    } catch {
      return "week";
    }
  });
  const [metric, setMetric] = useState<Metric>("cost");
  const [stats, setStats] = useState<UsageStats | null>(() => LAST.get(range) ?? null);
  const [error, setError] = useState<string | null>(null);
  // Bumped after a price changes, to read the figures again.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem("usage.range", range);
    } catch {
      // private storage: not remembered
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cached = LAST.get(range);
    if (cached) setStats(cached);
    const load = () =>
      daemon.usageStats(range).then(
        (s) => {
          if (cancelled) return;
          LAST.set(range, s);
          setStats(s);
          setError(null);
          // The first read of the transcripts: show it filling in.
          if (s.scanning) timer = setTimeout(load, 1500);
        },
        (err) => !cancelled && setError(errorText(err)),
      );
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [range, reload]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented options={RANGES} value={range} onChange={setRange} />
        <Segmented
          className="ml-auto"
          options={[
            { id: "cost", label: "Cost" },
            { id: "tokens", label: "Tokens" },
          ]}
          value={metric}
          onChange={(m) => setMetric(m as Metric)}
        />
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {!stats ? (
        !error && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Reading Claude Code's history…
          </div>
        )
      ) : (
        <>
          {stats.scanning && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Reading Claude Code's history for the first time; the figures will grow.
            </p>
          )}
          <Tiles stats={stats} />
          <Chart stats={stats} metric={metric} />
          <Limits stats={stats} />
          <Breakdown
            title="By model"
            rows={stats.models.map((m) => ({ key: m.model, label: m.model, dot: FAMILY_COLOR[familyOf(m.model)], t: m }))}
            metric={metric}
          />
          <Breakdown
            title="By project"
            note="The folder each session worked in. Folders inside a git repo count as the repo; a Kuroko project's tasks count as the project."
            rows={stats.projects.map((p) => ({
              key: p.path || p.label,
              label: p.label,
              sub: p.kuroko ? "Kuroko" : undefined,
              detail: p.where && p.where !== "~" && p.where !== p.label ? p.where : undefined,
              title: p.path,
              t: p,
            }))}
            metric={metric}
          />
          <ModelPrices stats={stats} onChanged={() => setReload((n) => n + 1)} />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Every Claude Code session on this Mac, in Kuroko or a terminal, read from its transcripts (<span className="font-mono">~/.claude/projects</span>). Costs are
            estimates at Anthropic's list prices (as of {stats.pricesAsOf}); a plan or a company's rates can differ.
            {stats.since && <> Kept here from {new Date(stats.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}, even once Claude Code deletes old transcripts.</>}
            {stats.totals.unpricedReplies > 0 && <> {stats.totals.unpricedReplies.toLocaleString()} replies from models without a known price count as US$0.</>}
          </p>
        </>
      )}
    </div>
  );
}

function Segmented<T extends string>({ options, value, onChange, className }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn("flex rounded-md border p-0.5 text-xs", className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn("rounded px-2.5 py-1 transition-colors", value === o.id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Tiles({ stats }: { stats: UsageStats }) {
  const t = stats.totals;
  const tokens = tokensOf(t);
  const days = Math.max(1, Math.round((Date.parse(stats.to) - Date.parse(stats.from)) / 86_400_000));
  const prompt = t.input + t.cacheRead + t.cacheWrite;
  const cacheRate = prompt ? t.cacheRead / prompt : 0;
  const delta = (now: number, before: number | undefined) => {
    if (before === undefined || stats.previous === null) return null;
    const prior = stats.range === "day" ? "yesterday by now" : stats.range === "week" ? "prior 7 days" : stats.range === "month" ? "prior 30 days" : "prior 90 days";
    if (!before) return now ? `none ${stats.range === "day" ? "" : "in the "}${prior}` : null;
    const pct = Math.round(((now - before) / before) * 100);
    return `${pct > 0 ? "+" : ""}${pct}% vs ${prior}`;
  };
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile label="Cost (estimated, USD)" value={formatCost(t.cost)} note={delta(t.cost, stats.previous?.cost)} />
      <Tile label="Tokens" value={formatTokens(tokens)} note={`${formatTokens(t.output)} written by Claude`} />
      <Tile
        label={stats.range === "day" ? "Replies" : "Per day"}
        value={stats.range === "day" ? t.replies.toLocaleString() : formatCost(t.cost / days)}
        note={stats.range === "day" ? `${t.sessions} session${t.sessions === 1 ? "" : "s"}` : `${t.replies.toLocaleString()} replies, ${t.sessions} sessions`}
      />
      <Tile label="From cache" value={`${Math.round(cacheRate * 100)}%`} note="of input; far cheaper than new" />
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className="rounded-lg border px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-xl font-medium tabular-nums">{value}</div>
      {note && <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{note}</div>}
    </div>
  );
}

function bucketLabel(iso: string, bucket: UsageStats["bucket"], long = false): string {
  const d = new Date(iso);
  if (bucket === "hour") return d.toLocaleTimeString(undefined, { hour: "numeric" });
  if (bucket === "month") return d.toLocaleDateString(undefined, { month: long ? "long" : "short", year: long ? "numeric" : undefined });
  if (bucket === "week") return `${long ? "Week of " : ""}${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return d.toLocaleDateString(undefined, long ? { weekday: "long", day: "numeric", month: "short" } : { day: "numeric", month: "short" });
}

/** A 1-2-5 step that gives about three gridlines up to `max`. */
function niceMax(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 1, step: 0.5 };
  const raw = max / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  return { top: Math.ceil(max / step) * step, step };
}

function Chart({ stats, metric }: { stats: UsageStats; metric: Metric }) {
  const [hover, setHover] = useState<number | null>(null);
  // Models hidden from the chart (clicked off in its legend); remembered.
  const [hidden, setHidden] = useState<Set<Family>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("usage.hidden") ?? "[]") as Family[]);
    } catch {
      return new Set();
    }
  });
  const toggle = (f: Family) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (!next.delete(f)) next.add(f);
      try {
        localStorage.setItem("usage.hidden", JSON.stringify([...next]));
      } catch {
        // private storage: not remembered
      }
      return next;
    });
  const showAll = () => {
    setHidden(new Set());
    try {
      localStorage.removeItem("usage.hidden");
    } catch {
      // private storage
    }
  };
  const bars = useMemo(
    () =>
      stats.buckets.map((b) => {
        const fam = new Map<Family, number>();
        const byModel = Object.fromEntries(Object.entries(b.byModel).filter(([model]) => !hidden.has(familyOf(model))));
        for (const [model, t] of Object.entries(byModel)) fam.set(familyOf(model), (fam.get(familyOf(model)) ?? 0) + valueOf(t, metric));
        const total = [...fam.values()].reduce((a, v) => a + v, 0);
        return { start: b.start, fam, total, byModel };
      }),
    [stats, metric, hidden],
  );
  // Every model in the range is in the legend (hidden ones dimmed); only shown ones are drawn.
  const inRange = FAMILIES.filter((f) => stats.buckets.some((b) => Object.entries(b.byModel).some(([m, t]) => familyOf(m) === f && valueOf(t, metric) > 0)));
  const present = inRange.filter((f) => !hidden.has(f));
  // A line per model: the axis reaches the highest single model.
  const peak = Math.max(0, ...bars.flatMap((b) => [...b.fam.values()]));
  const { top, step } = niceMax(peak);
  // What's drawn: each line's points and the axis glide to new figures.
  const anim = useTween(
    bars.map((b) => FAMILIES.map((f) => b.fam.get(f) ?? 0)),
    top,
    metric,
  );
  const W = 640;
  const H = 180;
  const pad = { l: 58, r: 4, t: 8, b: 22 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const slot = plotW / Math.max(1, bars.length);
  const y = (v: number) => pad.t + plotH - (v / anim.top) * plotH;
  const cx = (i: number) => pad.l + i * slot + slot / 2;
  // About six labels along the bottom.
  const every = Math.max(1, Math.ceil(bars.length / 6));
  const h = hover !== null ? bars[hover] : null;

  return (
    <div className="rounded-lg border p-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="font-medium">{metric === "cost" ? "Cost" : "Tokens"} per {stats.bucket}</span>
        <span className="ml-auto flex flex-wrap items-center gap-x-1 gap-y-1 text-muted-foreground">
          {inRange.length > 1 &&
            inRange.map((f) => {
              const off = hidden.has(f);
              return (
                <button
                  key={f}
                  onClick={() => toggle(f)}
                  aria-pressed={!off}
                  title={off ? `Show ${f}` : `Hide ${f}`}
                  className={cn("flex items-center gap-1.5 rounded px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground", off && "opacity-50")}
                >
                  <span className={cn("size-2 rounded-sm", off && "ring-1 ring-current ring-inset")} style={{ background: off ? "transparent" : FAMILY_COLOR[f] }} />
                  <span className={cn(off && "line-through")}>{f}</span>
                </button>
              );
            })}
          {inRange.length === 1 && (
            <span className="flex items-center gap-1.5 px-1.5">
              <span className="size-2 rounded-sm" style={{ background: FAMILY_COLOR[inRange[0]] }} />
              {inRange[0]}
            </span>
          )}
          {hidden.size > 0 && inRange.some((f) => hidden.has(f)) && (
            <button onClick={showAll} className="rounded px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground">
              Show all
            </button>
          )}
        </span>
      </div>
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full"
          role="img"
          aria-label={`${metric === "cost" ? "Cost" : "Tokens"} per ${stats.bucket}`}
          // The nearest column to the pointer, worked out from where it is (not from what it last
          // entered, which could leave a value showing after the pointer had gone).
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - box.left) / box.width) * W;
            const i = Math.floor((x - pad.l) / slot);
            setHover(x < pad.l || i < 0 || i >= bars.length ? null : i);
          }}
          onPointerLeave={() => setHover(null)}
        >
          {/* Switching cost ↔ tokens: the axis fades into its new units while the marks glide. */}
          <g key={metric} className="animate-in fade-in-0 duration-300">
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
            .filter((v) => v <= anim.top * 1.001)
            .map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-border" strokeWidth={1} />
              <text x={pad.l - 6} y={y(v) + 3.5} textAnchor="end" fontSize={10} className="fill-muted-foreground tabular-nums">
                {formatValue(v, metric)}
              </text>
            </g>
          ))}
          </g>
            <g>
              {hover !== null && (
                <line x1={cx(hover)} x2={cx(hover)} y1={pad.t} y2={pad.t + plotH} stroke="currentColor" className="text-muted-foreground/40" strokeWidth={1} />
              )}
              {present.map((f) => {
                const j = FAMILIES.indexOf(f);
                const pts = bars.map((_, i) => ({ x: cx(i), y: y(anim.vals[i]?.[j] ?? 0) }));
                return (
                  <g key={f}>
                    <path d={smoothArea(pts, pad.t + plotH)} fill={FAMILY_COLOR[f]} opacity={0.08} />
                    <path d={smoothPath(pts)} fill="none" stroke={FAMILY_COLOR[f]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    {/* One bucket has no line to draw: a dot instead. */}
                    {(bars.length === 1 || hover !== null) && (
                      <circle
                        cx={cx(hover ?? 0)}
                        cy={y(anim.vals[hover ?? 0]?.[j] ?? 0)}
                        r={4}
                        fill={FAMILY_COLOR[f]}
                        stroke="currentColor"
                        className="text-background"
                        strokeWidth={2}
                      />
                    )}
                  </g>
                );
              })}
            </g>
          {bars.map((b, i) =>
            i % every === 0 ? (
              <text key={b.start} x={cx(i)} y={H - 6} textAnchor="middle" fontSize={10} className="fill-muted-foreground">
                {bucketLabel(b.start, stats.bucket)}
              </text>
            ) : null,
          )}
        </svg>
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute top-1 z-10 min-w-44 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md"
            style={(() => {
              const frac = (pad.l + hover * slot + slot / 2) / W;
              return frac > 0.6 ? { right: `${(1 - frac) * 100 + 2}%` } : { left: `${frac * 100 + 2}%` };
            })()}
          >
            <div className="mb-1 font-medium">{bucketLabel(h.start, stats.bucket, true)}</div>
            {Object.entries(h.byModel)
              .sort((a, b) => valueOf(b[1], metric) - valueOf(a[1], metric))
              .map(([model, t]) => (
                <div key={model} className="flex items-center gap-2">
                  <span className="size-2 shrink-0 rounded-sm" style={{ background: FAMILY_COLOR[familyOf(model)] }} />
                  <span className="text-muted-foreground">{model}</span>
                  <span className="ml-auto pl-3 tabular-nums">{formatValue(valueOf(t, metric), metric)}</span>
                </div>
              ))}
            {Object.keys(h.byModel).length === 0 ? (
              <div className="text-muted-foreground">Nothing</div>
            ) : (
              Object.keys(h.byModel).length > 1 && (
                <div className="mt-1 flex border-t pt-1">
                  <span className="text-muted-foreground">Total</span>
                  <span className="ml-auto tabular-nums">{formatValue(h.total, metric)}</span>
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The plan's 5-hour and weekly limits; on a gateway, a note that they don't apply. */
function Limits({ stats }: { stats: UsageStats }) {
  const limits = usePlanLimits();
  const portkey = usePortkeyBudget();
  if (portkey) return <PortkeyCard b={portkey} />;
  if (stats.gateway) {
    return (
      <div className="rounded-lg border px-3 py-2.5 text-sm text-muted-foreground">
        Claude Code goes through a gateway (<span className="font-mono text-xs">{stats.gateway.host}</span>), so a Claude plan's limits don't apply; spending limits, if any, are set there.
      </div>
    );
  }
  if (!limits || (!limits.fiveHour && !limits.weekly)) return null;
  return (
    <div className="rounded-lg border px-3 py-2.5">
      <div className="mb-2 flex items-baseline text-xs">
        <span className="font-medium">Plan limits</span>
        {limits.plan && <span className="ml-2 text-muted-foreground capitalize">{limits.plan}</span>}
        <span className="ml-auto text-muted-foreground">Account-wide: claude.ai and every Claude Code count</span>
      </div>
      <div className="space-y-2.5">
        {limits.fiveHour && <LimitBar label="5-hour window" percent={limits.fiveHour.percent} resetsAt={limits.fiveHour.resetsAt} windowMs={5 * 3_600_000} />}
        {limits.weekly && <LimitBar label="Weekly" percent={limits.weekly.percent} resetsAt={limits.weekly.resetsAt} windowMs={7 * 86_400_000} />}
      </div>
    </div>
  );
}

/** Beside "Ahead of pace": when it's used up at this rate. */
function RunsOut({ when }: { when: string | null }) {
  return when && <span className="tabular-nums">· runs out around {when}</span>;
}

/** Portkey's budget (Claude Code through Portkey; weekly or monthly): spent of the cap, when it resets, and each day's spend. */
function PortkeyCard({ b }: { b: PortkeyBudget }) {
  const paceDays = usePortkeyPaceDays();
  if (b.status === "expired") {
    return (
      <div className="rounded-lg border border-red-500/40 bg-red-500/5 px-3 py-2.5 text-xs">
        <div className="mb-1 font-medium">Portkey budget</div>
        <p className="text-red-400">Portkey refused your key: it has expired or been revoked. Replace it in Settings → Claude & chats → Gateway, and your budget shows here again.</p>
      </div>
    );
  }
  if (b.limit == null || b.used == null || b.limit <= 0) return null;
  const pct = (b.used / b.limit) * 100;
  const shown = Math.max(0, Math.min(100, pct));
  const color = budgetColor(pct);
  const reset = b.resetsAt
    ? new Date(b.resetsAt).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : null;
  const pace = paceOf(shown, b.resetsAt, portkeyWindowMs(b), Date.now(), paceDays);
  const days = b.periodStart ? spendByDay(b.points, b.periodStart, b.resetsAt) : [];
  const monthly = b.period === "monthly";
  const top = Math.max(...days.map((d) => d.cost), 0);
  return (
    <div className="rounded-lg border px-3 py-2.5 text-xs">
      <div className="mb-2 flex items-baseline">
        <span className="font-medium">Portkey budget</span>
        <span className="ml-1.5 text-muted-foreground">{periodWord(b)}</span>
        <span className="ml-auto text-muted-foreground">This key's spend, as Portkey counts it</span>
      </div>
      <div className="mb-1 flex items-baseline gap-2">
        <span className="tabular-nums">
          <span className={cn("text-sm font-medium", color.text)}>${b.used.toFixed(2)}</span>
          <span className="text-muted-foreground"> of ${b.limit.toLocaleString()}</span>
        </span>
        {pace && (
          <span
            className={cn("flex items-center gap-1", pace.pace === "ahead" ? "text-amber-400" : "text-muted-foreground")}
            title={paceText(pace, shown, paceDays)}
          >
            {pace.pace === "ahead" ? <TrendingUp className="size-3" /> : pace.pace === "under" ? <TrendingDown className="size-3" /> : <Minus className="size-3" />}
            {pace.pace === "ahead" ? "Ahead of pace" : pace.pace === "under" ? "Under pace" : "On pace"}
            <RunsOut when={runsOutText(pace, shown)} />
          </span>
        )}
        <span className="ml-auto tabular-nums text-muted-foreground">
          {Math.round(pct)}% used
          {reset && (
            <span title={`Resets ${reset}`}> · {resetText(b.resetsAt)!.replace(/^R/, "r")}</span>
          )}
        </span>
      </div>
      <div className="relative h-1.5 rounded-full bg-muted">
        <div className={cn("h-full rounded-full", color.bar)} style={{ width: `${shown}%` }} />
        {pace && <div className="absolute -top-0.5 h-2.5 w-px bg-foreground/60" style={{ left: `${pace.elapsed * 100}%` }} />}
      </div>
      {days.length > 0 && top > 0 && <DailySpend days={days} top={top} monthly={monthly} paceDays={paceDays} />}
      {/* A week's chart picks the days itself (its day names); a month's dates can't, so a compact picker. */}
      {(monthly || !(days.length > 0 && top > 0)) && <PaceDays days={paceDays} />}
    </div>
  );
}

/** Above a week's chart: which days pace counts, and the quick switch between weekdays and every day. */
function PaceSummary({ days }: { days: number[] }) {
  const weekdays = days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d));
  return (
    <span className="ml-auto flex items-baseline gap-1.5 text-[11px]" title="Only the underlined days count as time going by: the pace mark, ahead or under pace, and when it would run out. Click a day name to count or skip it.">
      <span>Pace counts {daysText(days) === "every day" ? "every day" : daysText(days)}</span>
      <span className="text-muted-foreground/50">·</span>
      <button onClick={() => setPortkeyPaceDays(weekdays ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5])} className="text-sky-400/90 hover:text-sky-300">
        {weekdays ? "every day" : "weekdays only"}
      </button>
    </span>
  );
}

/**
 * Which days the budget's pace counts: a work budget that isn't spent at weekends paces on
 * Monday to Friday, so a quiet weekend doesn't read as "under pace" and Monday as "ahead".
 */
function PaceDays({ days }: { days: number[] }) {
  const on = new Set(days);
  // Monday first, as a work week reads.
  const order = [1, 2, 3, 4, 5, 6, 0];
  const name = ["S", "M", "T", "W", "T", "F", "S"];
  const full = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const weekdays = days.length === 5 && [1, 2, 3, 4, 5].every((d) => on.has(d));
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5">
      <span className="text-muted-foreground" title="Only these days count as time going by: the pace mark, ahead or under pace, and when it would run out">
        Pace counts
      </span>
      <div className="flex gap-0.5">
        {order.map((d) => (
          <button
            key={d}
            role="checkbox"
            aria-checked={on.has(d)}
            aria-label={full[d]}
            title={on.has(d) ? `${full[d]} counts: click to skip it` : `${full[d]} is skipped: click to count it`}
            disabled={on.has(d) && on.size === 1}
            onClick={() => setPortkeyPaceDays(on.has(d) ? days.filter((x) => x !== d) : [...days, d])}
            className={cn(
              "size-6 rounded-md text-[11px] font-medium transition-colors disabled:cursor-not-allowed",
              on.has(d) ? "bg-sky-500/20 text-sky-300 hover:bg-sky-500/30" : "bg-muted/50 text-muted-foreground/60 hover:bg-muted",
            )}
          >
            {name[d]}
          </button>
        ))}
      </div>
      <button
        onClick={() => setPortkeyPaceDays(weekdays ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5])}
        className="rounded-md px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {weekdays ? "Every day" : "Weekdays only"}
      </button>
      <span className="ml-auto text-muted-foreground/80">{daysText(days) === "every day" ? "Every day counts" : `Counting ${daysText(days)}`}</span>
    </div>
  );
}

/**
 * The week's spend each day, as a smooth line over the days gone by (days to come: just their
 * labels, dimmed). Pointing at a day shows its spend; leaving clears it.
 */
function DailySpend({ days, top, monthly, paceDays }: { days: { day: Date; cost: number; future: boolean }[]; top: number; monthly: boolean; paceDays: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 64;
  const pad = { l: 6, r: 6, t: 8, b: 4 };
  const slot = (W - pad.l - pad.r) / days.length;
  const cx = (i: number) => pad.l + slot * i + slot / 2;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const past = days.filter((d) => !d.future);
  const pts = past.map((d, i) => ({ x: cx(i), y: y(d.cost) }));
  const h = hover !== null ? days[hover] : null;
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-baseline gap-2 text-muted-foreground">
        <span>Each day</span>
        {!monthly && <PaceSummary days={paceDays} />}
      </div>
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full overflow-visible"
          role="img"
          aria-label="Spend each day this week"
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const i = Math.floor((((e.clientX - box.left) / box.width) * W - pad.l) / slot);
            setHover(i >= 0 && i < days.length ? i : null);
          }}
          onPointerLeave={() => setHover(null)}
        >
          <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke="currentColor" className="text-border" strokeWidth={1} />
          {hover !== null && <line x1={cx(hover)} x2={cx(hover)} y1={pad.t - 4} y2={H - pad.b} stroke="currentColor" className="text-muted-foreground/40" strokeWidth={1} />}
          <path d={smoothArea(pts, H - pad.b)} className="fill-sky-400/10" />
          <path d={smoothPath(pts)} fill="none" stroke="currentColor" className="text-sky-400" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {pts.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={hover === i ? 4 : 2.5} stroke="currentColor" strokeWidth={hover === i ? 2 : 0} className="fill-sky-400 text-background" />
          ))}
        </svg>
        {h && hover !== null && (
          <div
            // Centred over its day; the first and last day's keep inside the card.
            className={cn(
              "pointer-events-none absolute -top-7 z-10 rounded-md border bg-popover px-2 py-1 text-[11px] whitespace-nowrap shadow-md",
              hover === 0 ? "-translate-x-2" : hover === days.length - 1 ? "-translate-x-[calc(100%-0.5rem)]" : "-translate-x-1/2",
            )}
            style={{ left: `${(cx(hover) / W) * 100}%` }}
          >
            <span className="text-muted-foreground">{spendDayLabel(h.day)}</span>{" "}
            <span className="tabular-nums">{h.future ? "still to come" : `$${h.cost.toFixed(2)}`}</span>
          </div>
        )}
      </div>
      <div className="mt-1 flex">
        {/* A week: each day's name, also the switch for whether it counts towards pace (an
            underline under the days that do, joined across neighbours). A month: its dates, every
            fifth (and the one pointed at). */}
        {days.map((d, i) => {
          if (monthly)
            return (
              <span key={d.day.toISOString()} className={cn("flex-1 text-center text-[10px] text-muted-foreground transition-colors", d.future && "opacity-50", hover === i && "text-foreground")}>
                {i % 5 === 0 || hover === i ? d.day.getDate() : ""}
              </span>
            );
          const wd = d.day.getDay();
          const on = paceDays.includes(wd);
          const prevOn = i > 0 && paceDays.includes(days[i - 1].day.getDay());
          const nextOn = i < days.length - 1 && paceDays.includes(days[i + 1].day.getDay());
          const name = d.day.toLocaleDateString(undefined, { weekday: "long" });
          return (
            <button
              key={d.day.toISOString()}
              role="checkbox"
              aria-checked={on}
              disabled={on && paceDays.length === 1}
              onClick={() => setPortkeyPaceDays(on ? paceDays.filter((x) => x !== wd) : [...paceDays, wd])}
              title={on ? `${name} counts towards pace: click to skip it` : `${name} is skipped for pace: click to count it`}
              className={cn("group/day relative flex-1 pt-0.5 pb-1.5 text-center text-[10px] transition-colors disabled:cursor-default", on ? "text-foreground/80" : "text-muted-foreground/50", hover === i && "text-foreground", "hover:text-foreground")}
            >
              {d.day.toLocaleDateString(undefined, { weekday: "short" })}
              <span
                className={cn(
                  "absolute bottom-0 h-0.5 transition-colors",
                  prevOn && on ? "left-0" : "left-1",
                  nextOn && on ? "right-0" : "right-1",
                  on ? "bg-sky-400/70 group-hover/day:bg-sky-300" : "rounded-full bg-transparent group-hover/day:bg-muted-foreground/30",
                  on && !prevOn && "rounded-l-full",
                  on && !nextOn && "rounded-r-full",
                )}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LimitBar({ label, percent, resetsAt, windowMs }: { label: string; percent: number; resetsAt: string | null; windowMs: number }) {
  const p = Math.max(0, Math.min(100, percent));
  const reset = resetsAt
    ? new Date(resetsAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
    : null;
  const pace = paceOf(p, resetsAt, windowMs);
  return (
    <div className="text-xs">
      <div className="mb-1 flex gap-2">
        <span>{label}</span>
        {pace && (
          <span
            className={cn("flex items-center gap-1", pace.pace === "ahead" ? "text-amber-400" : "text-muted-foreground")}
            title={paceText(pace, p)}
          >
            {pace.pace === "ahead" ? <TrendingUp className="size-3" /> : pace.pace === "under" ? <TrendingDown className="size-3" /> : <Minus className="size-3" />}
            {pace.pace === "ahead" ? "Ahead of pace" : pace.pace === "under" ? "Under pace" : "On pace"}
            <RunsOut when={runsOutText(pace, p)} />
          </span>
        )}
        <span className="ml-auto tabular-nums text-muted-foreground">
          {Math.round(p)}% used{reset && ` · resets ${reset}`}
        </span>
      </div>
      <div className="relative h-1.5 rounded-full bg-muted">
        {/* Claude's orange (these are Claude's limits); red when nearly used up. Amber at 70%
            would barely differ from the orange, and "Ahead of pace" already warns. */}
        <div className="h-full rounded-full" style={{ width: `${p}%`, background: p >= 90 ? "#f87171" : FAMILY_COLOR.Opus }} />
        {/* How much of the window has gone by: using less than this is under pace. */}
        {pace && <div className="absolute -top-0.5 h-2.5 w-px bg-foreground/60" style={{ left: `${pace.elapsed * 100}%` }} />}
      </div>
    </div>
  );
}

function Breakdown({
  title,
  note,
  rows,
  metric,
}: {
  title: string;
  note?: string;
  rows: { key: string; label: string; sub?: string; detail?: string; title?: string; dot?: string; t: UsageTotals }[];
  metric: Metric;
}) {
  if (!rows.length) return null;
  const total = rows.reduce((a, r) => a + valueOf(r.t, metric), 0);
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="shrink-0 text-sm font-medium">{title}</h3>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </div>
      <div className="overflow-hidden rounded-lg border text-sm">
        <table className="w-full table-fixed">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-1.5 text-left font-normal">Name</th>
              <th className="w-24 px-3 py-1.5 text-right font-normal">Cost</th>
              <th className="w-24 px-3 py-1.5 text-right font-normal">Tokens</th>
              <th className="hidden w-20 px-3 py-1.5 text-right font-normal sm:table-cell">Replies</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => {
              const share = total ? valueOf(r.t, metric) / total : 0;
              return (
                <tr key={r.key}>
                  <td className="px-3 py-1.5" title={r.title}>
                    <div className="flex min-w-0 items-center gap-2">
                      {r.dot && <span className="size-2 shrink-0 rounded-sm" style={{ background: r.dot }} />}
                      <span className="max-w-[60%] shrink-0 truncate">{r.label}</span>
                      {r.detail && <span className="min-w-0 truncate text-xs text-muted-foreground">{r.detail}</span>}
                      {r.sub && <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">{r.sub}</span>}
                      <span className="ml-auto hidden h-1 w-16 shrink-0 overflow-hidden rounded-full bg-muted md:block" aria-hidden>
                        <span className="block h-full rounded-full bg-foreground/40" style={{ width: `${share * 100}%` }} />
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatCost(r.t.cost)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatTokens(tokensOf(r.t))}</td>
                  <td className="hidden px-3 py-1.5 text-right tabular-nums text-muted-foreground sm:table-cell">{r.t.replies.toLocaleString()}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Models without a known price (a gateway's own names, a new model), and the prices
 * you've set: your own per million tokens, or "counts as" a priced model.
 */
function ModelPrices({ stats, onChanged }: { stats: UsageStats; onChanged: () => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const set = new Set(stats.overrides.map((o) => o.model));
  const rows = [
    ...stats.unpriced.filter((u) => !set.has(u.model)).map((u) => ({ model: u.model, replies: u.replies, override: null as ModelPrice | null })),
    ...stats.overrides.map((o) => ({ model: o.model, replies: null as number | null, override: o })),
  ];
  const nameOf = (id: string) => stats.pricedModels.find((m) => m.id === id)?.name ?? id;
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="text-sm font-medium">Model prices</h3>
        <span className="text-xs text-muted-foreground">For a model without a list price, like a gateway's own name for one.</span>
        {!adding && (
          <button onClick={() => setAdding(true)} className="ml-auto shrink-0 text-xs text-muted-foreground transition-colors hover:text-foreground">
            Add a model…
          </button>
        )}
      </div>
      <div className="divide-y rounded-lg border text-sm">
        {rows.length === 0 && !adding && <p className="px-3 py-2.5 text-xs text-muted-foreground">Every model used has a price.</p>}
        {rows.map((r) =>
          editing === r.model ? (
            <PriceEditor key={r.model} stats={stats} model={r.model} current={r.override} onDone={(changed) => (setEditing(null), changed && onChanged())} />
          ) : (
            <div key={r.model} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 truncate font-mono text-xs" title={r.model}>
                {r.model}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {r.override?.mapTo
                  ? `counts as ${nameOf(r.override.mapTo)}`
                  : r.override?.price
                    ? `US$${r.override.price.input} in · US$${r.override.price.output} out per million`
                    : `no price · ${r.replies?.toLocaleString()} replies count as US$0`}
              </span>
              <button onClick={() => setEditing(r.model)} className="shrink-0 rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-muted">
                {r.override ? "Edit" : "Set price"}
              </button>
            </div>
          ),
        )}
        {adding && <PriceEditor stats={stats} model="" current={null} onDone={(changed) => (setAdding(false), changed && onChanged())} />}
      </div>
    </div>
  );
}

const PRICE_FIELDS = [
  ["input", "Input"],
  ["output", "Output"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
] as const;

function PriceEditor({ stats, model, current, onDone }: { stats: UsageStats; model: string; current: ModelPrice | null; onDone: (changed: boolean) => void }) {
  const [id, setId] = useState(model);
  const [mode, setMode] = useState<"map" | "price">(current?.price ? "price" : "map");
  const [mapTo, setMapTo] = useState(current?.mapTo ?? stats.pricedModels[0]?.id ?? "");
  const [price, setPrice] = useState<Record<string, string>>(() =>
    Object.fromEntries(PRICE_FIELDS.map(([k]) => [k, current?.price?.[k] != null ? String(current.price[k]) : ""])),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const save = async (change: { mapTo?: string; price?: ModelPrice["price"] }) => {
    setBusy(true);
    setError(null);
    try {
      await daemon.setModelPrice(id.trim(), change);
      onDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    if (!id.trim()) return setError("Which model? Its id as Claude Code records it.");
    if (mode === "map") return void save({ mapTo });
    const input = num(price.input);
    const output = num(price.output);
    if (input === null || output === null) return setError("Input and output prices are needed.");
    void save({ price: { input, output, cacheRead: num(price.cacheRead), cacheWrite: num(price.cacheWrite) } });
  };
  return (
    <div className="space-y-2.5 bg-muted/30 px-3 py-2.5 text-xs">
      {model ? (
        <div className="font-mono">{model}</div>
      ) : (
        <input autoFocus value={id} onChange={(e) => setId(e.target.value)} placeholder="Model id, e.g. my-gateway-opus" className="w-full rounded-md border bg-transparent px-2 py-1 font-mono outline-none focus:border-sky-500/70" />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5">
          <input type="radio" checked={mode === "map"} onChange={() => setMode("map")} /> Counts as
        </label>
        <select
          value={mapTo}
          disabled={mode !== "map"}
          onChange={(e) => setMapTo(e.target.value)}
          className="rounded-md border bg-background px-1.5 py-0.5 disabled:opacity-50"
        >
          {stats.pricedModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5">
          <input type="radio" checked={mode === "price"} onChange={() => setMode("price")} /> Its own price
        </label>
      </div>
      {mode === "price" && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PRICE_FIELDS.map(([k, label]) => (
            <label key={k} className="space-y-1">
              <span className="text-muted-foreground">
                {label} {k.startsWith("cache") && <span className="text-muted-foreground/70">(optional)</span>}
              </span>
              <span className="flex items-center gap-1 rounded-md border px-2 py-1 focus-within:border-sky-500/70">
                US$
                <input
                  inputMode="decimal"
                  value={price[k]}
                  onChange={(e) => setPrice((p) => ({ ...p, [k]: e.target.value }))}
                  placeholder={k.startsWith("cache") ? "as input" : "0.00"}
                  className="min-w-0 flex-1 bg-transparent tabular-nums outline-none"
                />
              </span>
            </label>
          ))}
          <span className="col-span-full text-muted-foreground">US dollars per million tokens.</span>
        </div>
      )}
      {error && <p className="text-red-400">{error}</p>}
      <div className="flex items-center gap-2">
        <button disabled={busy} onClick={submit} className="rounded-md bg-sky-600 px-2.5 py-1 font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-60">
          Save
        </button>
        <button disabled={busy} onClick={() => onDone(false)} className="rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          Cancel
        </button>
        {current && (
          <button disabled={busy} onClick={() => void save({})} className="ml-auto rounded-md px-2 py-1 text-red-400 transition-colors hover:bg-red-500/10">
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Numbers that glide to new values (ease-out, 350 ms): the chart's bars and its axis.
 * When the unit changes (cost ↔ tokens) the old figures mean nothing in the new one, so
 * the marks glide from the heights they had to their new heights, and the axis takes its
 * new scale at once (it fades in), rather than both sliding across a million-fold range.
 * When the number of bars changes (another range), they grow up from nothing instead
 * of sliding sideways, as they do when the page opens. Reduced motion: straight to the new values.
 */
function useTween(target: number[][], top: number, unit: string, ms = 350): { vals: number[][]; top: number } {
  // First drawn: the bars grow up from the axis.
  const [shown, setShown] = useState(() => ({ vals: target.map((row) => row.map(() => 0)), top }));
  const unitRef = useRef(unit);
  const current = useRef(shown);
  const key = JSON.stringify([target, top]);
  useEffect(() => {
    const goal = { vals: target, top };
    let reduce = false;
    try {
      reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      // no media queries: animate
    }
    let from = current.current;
    if (unitRef.current !== unit) {
      unitRef.current = unit;
      // Same heights on screen, in the new unit.
      const k = top / (from.top || 1);
      from = { vals: from.vals.map((row) => row.map((v) => v * k)), top };
    }
    if (reduce || JSON.stringify([from.vals, from.top]) === key) {
      current.current = goal;
      setShown(goal);
      return;
    }
    const regrow = from.vals.length !== target.length;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      const e = 1 - (1 - k) ** 3;
      const next = {
        vals: target.map((row, i) => row.map((v, j) => {
          const a = regrow ? 0 : (from.vals[i]?.[j] ?? 0);
          return a + (v - a) * e;
        })),
        top: from.top + (top - from.top) * e,
      };
      current.current = next;
      setShown(next);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}
