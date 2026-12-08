import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import { budgetColor, usePlanLimits, usePortkeyBudget } from "@/lib/statusLine";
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
type ChartKind = "bars" | "line";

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
  // Bars (each day's models stacked) or lines (one per model, better for a trend); remembered.
  const [kind, setKindState] = useState<ChartKind>(() => {
    try {
      return localStorage.getItem("usage.chart") === "line" ? "line" : "bars";
    } catch {
      return "bars";
    }
  });
  const setKind = (k: ChartKind) => {
    setKindState(k);
    try {
      localStorage.setItem("usage.chart", k);
    } catch {
      // private storage: not remembered
    }
  };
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
  // Stacked bars reach each day's total; lines only the highest single model.
  const peak = kind === "bars" ? Math.max(0, ...bars.map((b) => b.total)) : Math.max(0, ...bars.flatMap((b) => [...b.fam.values()]));
  const { top, step } = niceMax(peak);
  // What's drawn: each bar's parts (or each line's points) and the axis glide to new figures.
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
  const barW = Math.max(2, Math.min(28, slot * 0.7));
  const y = (v: number) => pad.t + plotH - (v / anim.top) * plotH;
  const cx = (i: number) => pad.l + i * slot + slot / 2;
  // About six labels along the bottom.
  const every = Math.max(1, Math.ceil(bars.length / 6));
  const h = hover !== null ? bars[hover] : null;

  return (
    <div className="rounded-lg border p-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="font-medium">{metric === "cost" ? "Cost" : "Tokens"} per {stats.bucket}</span>
        <Segmented
          className="p-px text-[11px] [&_button]:px-2 [&_button]:py-0.5"
          options={[
            { id: "bars", label: "Bars" },
            { id: "line", label: "Line" },
          ]}
          value={kind}
          onChange={setKind}
        />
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
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`${metric === "cost" ? "Cost" : "Tokens"} per ${stats.bucket}`} onMouseLeave={() => setHover(null)}>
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
          {kind === "line" && (
            <g key="line" className="animate-in fade-in-0 duration-300">
              {hover !== null && (
                <line x1={cx(hover)} x2={cx(hover)} y1={pad.t} y2={pad.t + plotH} stroke="currentColor" className="text-muted-foreground/40" strokeWidth={1} />
              )}
              {present.map((f) => {
                const j = FAMILIES.indexOf(f);
                const pts = bars.map((_, i) => `${cx(i)},${y(anim.vals[i]?.[j] ?? 0)}`);
                return (
                  <g key={f}>
                    <path d={`M${pts.join(" L")}`} fill="none" stroke={FAMILY_COLOR[f]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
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
          )}
          <g key={kind} className="animate-in fade-in-0 duration-300">
          {bars.map((b, i) => {
            const x = pad.l + i * slot + (slot - barW) / 2;
            let acc = 0;
            const drawn = anim.vals[i] ?? [];
            const segs = present.filter((f) => (drawn[FAMILIES.indexOf(f)] ?? 0) > 0);
            return (
              <g key={b.start} opacity={kind === "line" || hover === null || hover === i ? 1 : 0.45}>
                {kind === "bars" && segs.map((f, j) => {
                  const v = drawn[FAMILIES.indexOf(f)];
                  const y0 = y(acc);
                  acc += v;
                  const y1 = y(acc);
                  // A 2px gap between stacked parts; the top part gets the rounded end.
                  const gap = j > 0 ? 2 : 0;
                  const hgt = Math.max(0, y0 - y1 - gap);
                  const last = j === segs.length - 1;
                  const r = last ? Math.min(4, barW / 2, hgt) : 0;
                  return hgt > 0 ? (
                    <path
                      key={f}
                      fill={FAMILY_COLOR[f]}
                      d={`M${x},${y0 - gap} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + barW - r} Q${x + barW},${y1} ${x + barW},${y1 + r} V${y0 - gap} Z`}
                    />
                  ) : null;
                })}
                {/* Hit area: the whole column, bigger than the bar. */}
                <rect x={pad.l + i * slot} y={pad.t} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
                {i % every === 0 && (
                  <text x={pad.l + i * slot + slot / 2} y={H - 6} textAnchor="middle" fontSize={10} className="fill-muted-foreground">
                    {bucketLabel(b.start, stats.bucket)}
                  </text>
                )}
              </g>
            );
          })}
          </g>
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

const WEEK_MS = 7 * 86_400_000;

/**
 * The week's spend by local day, every day the week touches (a week starting mid-morning
 * touches 8); days still to come are marked, with nothing at $0.
 */
export function spendByDay(points: { at: string; cost: number }[], weekStart: string, resetsAt: string | null, now = Date.now()): { day: Date; cost: number; future: boolean }[] {
  const start = new Date(weekStart);
  if (Number.isNaN(start.getTime())) return [];
  const end = resetsAt ? Date.parse(resetsAt) : start.getTime() + WEEK_MS;
  const first = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const days: { day: Date; cost: number; future: boolean }[] = [];
  for (let d = new Date(first); d.getTime() < end && days.length < 8; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    days.push({ day: d, cost: 0, future: d.getTime() > now });
  }
  for (const p of points) {
    const at = new Date(p.at);
    const i = days.findIndex((d) => d.day.getFullYear() === at.getFullYear() && d.day.getMonth() === at.getMonth() && d.day.getDate() === at.getDate());
    if (i >= 0) days[i].cost += p.cost;
  }
  return days;
}

/** Portkey's weekly budget (Claude Code through Portkey): spent of the cap, when it resets, and each day's spend. */
function PortkeyCard({ b }: { b: PortkeyBudget }) {
  if (b.status === "expired") {
    return (
      <div className="rounded-lg border border-red-500/40 bg-red-500/5 px-3 py-2.5 text-xs">
        <div className="mb-1 font-medium">Portkey weekly budget</div>
        <p className="text-red-400">Portkey refused your key: it has expired or been revoked. Renew it, and your budget shows here again.</p>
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
  const pace = paceOf(shown, b.resetsAt, WEEK_MS);
  const days = b.weekStart ? spendByDay(b.points, b.weekStart, b.resetsAt) : [];
  const top = Math.max(...days.map((d) => d.cost), 0);
  return (
    <div className="rounded-lg border px-3 py-2.5 text-xs">
      <div className="mb-2 flex items-baseline">
        <span className="font-medium">Portkey weekly budget</span>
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
            title={`${Math.round(pace.elapsed * 100)}% of the week has gone by`}
          >
            {pace.pace === "ahead" ? <TrendingUp className="size-3" /> : pace.pace === "under" ? <TrendingDown className="size-3" /> : <Minus className="size-3" />}
            {pace.pace === "ahead" ? "Ahead of pace" : pace.pace === "under" ? "Under pace" : "On pace"}
          </span>
        )}
        <span className="ml-auto tabular-nums text-muted-foreground">
          {Math.round(pct)}% used{reset && ` · resets ${reset}`}
        </span>
      </div>
      <div className="relative h-1.5 rounded-full bg-muted">
        <div className={cn("h-full rounded-full", color.bar)} style={{ width: `${shown}%` }} />
        {pace && <div className="absolute -top-0.5 h-2.5 w-px bg-foreground/60" style={{ left: `${pace.elapsed * 100}%` }} />}
      </div>
      {days.length > 0 && top > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-muted-foreground">Each day</div>
          <div className="flex items-end gap-1.5">
            {days.map((d) => {
              const label = d.day.toLocaleDateString(undefined, { weekday: "short" });
              return (
                <div
                  key={d.day.toISOString()}
                  className="group flex min-w-0 flex-1 flex-col items-center gap-1"
                  title={`${d.day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })}: ${d.future ? "still to come" : `$${d.cost.toFixed(2)}`}`}
                >
                  <span className="text-[10px] tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
                    {d.future ? "" : `$${d.cost < 10 ? d.cost.toFixed(2) : Math.round(d.cost)}`}
                  </span>
                  <div className="flex h-10 w-full items-end">
                    <div
                      className="w-full rounded-t-[4px] bg-sky-400/70 transition-colors group-hover:bg-sky-400"
                      style={{ height: d.cost > 0 ? `${Math.max(6, (d.cost / top) * 100)}%` : "2px", opacity: d.cost > 0 ? 1 : d.future ? 0.15 : 0.35 }}
                    />
                  </div>
                  <span className={cn("text-[10px] text-muted-foreground", d.future && "opacity-50")}>{label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Whether the limit is being used faster than the window passes: 60% used halfway
 * through is ahead of pace (it would run out before it resets). Within 5 points is on pace.
 */
function paceOf(percent: number, resetsAt: string | null, windowMs: number): { elapsed: number; pace: "ahead" | "on" | "under" } | null {
  if (!resetsAt) return null;
  const left = Date.parse(resetsAt) - Date.now();
  if (!Number.isFinite(left)) return null;
  const elapsed = Math.max(0, Math.min(1, 1 - left / windowMs));
  const gap = percent - elapsed * 100;
  return { elapsed, pace: gap > 5 ? "ahead" : gap < -5 ? "under" : "on" };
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
            title={`${Math.round(pace.elapsed * 100)}% of the window has gone by`}
          >
            {pace.pace === "ahead" ? <TrendingUp className="size-3" /> : pace.pace === "under" ? <TrendingDown className="size-3" /> : <Minus className="size-3" />}
            {pace.pace === "ahead" ? "Ahead of pace" : pace.pace === "under" ? "Under pace" : "On pace"}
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
