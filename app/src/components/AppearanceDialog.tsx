import { useRef, useState } from "react";
import { Ban, Layers, MessageSquare, Search, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { COLORS, ICONS, ICON_WORDS, ItemIcon, COLOR_ROWS } from "@/lib/appearance";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Project, Task } from "@/types";

export type AppearanceTarget = { kind: "task"; item: Task } | { kind: "project"; item: Project };

/** Pick an icon and colour for a project or task. Changes apply as you click. */
export function AppearanceDialog({
  target,
  onOpenChange,
  onError,
}: {
  target: AppearanceTarget | null;
  onOpenChange: (open: boolean) => void;
  onError: (message: string) => void;
}) {
  // Keep showing the last target while the dialog animates closed.
  const last = useRef<AppearanceTarget | null>(null);
  if (target) last.current = target;
  const shown = target ?? last.current;
  if (!shown) return null;

  const { kind, item } = shown;
  const fallback = kind === "project" ? Layers : MessageSquare;
  const set = (icon: string | null, color: string | null) =>
    daemon.setAppearance(kind, item.id, icon, color).catch((err) => onError(errorText(err)));

  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ItemIcon icon={item.icon} color={item.color} fallback={fallback} className="size-4" />
            <span className="truncate">{item.title}</span>
          </DialogTitle>
          <DialogDescription>Choose an icon and colour for this {kind}. Changes apply straight away.</DialogDescription>
        </DialogHeader>

        <AppearancePicker icon={item.icon} color={item.color} onChange={set} />

        <DialogFooter>
          <Button variant="ghost" onClick={() => set(null, null)} disabled={!item.icon && !item.color}>
            Reset
          </Button>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A square button showing the chosen icon; opens the picker in a popover (for "new" dialogs). */
export function AppearanceButton({
  icon,
  color,
  fallback,
  onChange,
}: {
  icon: string | null;
  color: string | null;
  fallback?: LucideIcon;
  onChange: (icon: string | null, color: string | null) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon" className="size-9 shrink-0" title="Icon and colour">
          <ItemIcon icon={icon} color={color} fallback={fallback} className="size-4" />
        </Button>
      </PopoverTrigger>
      {/* Kept inside the window: it flips above when there's more room there, and the icon grid shrinks to what's left. */}
      <PopoverContent align="start" collisionPadding={12} className="max-h-(--radix-popover-content-available-height) w-80">
        <AppearancePicker icon={icon} color={color} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

/** Colour swatches and an icon grid; reports every click as the new (icon, colour). */
export function AppearancePicker({
  icon,
  color,
  onChange,
}: {
  icon: string | null;
  color: string | null;
  onChange: (icon: string | null, color: string | null) => void;
}) {
  // Search by name or a related word ("money" finds the dollar, "home" the house).
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const icons = Object.entries(ICONS).filter(([name]) => !q || `${name} ${ICON_WORDS[name] ?? ""}`.replace(/-/g, " ").includes(q));
  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="shrink-0 space-y-2">
        <div className="text-xs font-medium text-muted-foreground">Colour</div>
        {/* A column per hue, lightest at the top, then the neutrals and "no colour": see COLOR_ROWS. */}
        <div className="grid grid-cols-8 justify-items-center gap-y-1.5">
          {COLOR_ROWS.flatMap((row, i) =>
            row.map((name, j) => (
              // Each row starts on a new line, so a short last row doesn't run on.
              <Swatch key={name} title={COLORS[name].label} selected={color === name} onClick={() => onChange(icon, name)} className={j === 0 && i > 0 ? "col-start-1" : undefined}>
                <span className={cn("size-4 rounded-full", COLORS[name].swatch)} />
              </Swatch>
            )),
          )}
          <Swatch title="No colour" selected={!color} onClick={() => onChange(icon, null)}>
            <Ban className="size-3.5 text-muted-foreground" />
          </Swatch>
          {/* A colour no longer offered (indigo), still shown while it's the chosen one. */}
          {color && COLORS[color] && !COLOR_ROWS.some((row) => row.includes(color)) && (
            <Swatch title={COLORS[color].label} selected onClick={() => {}}>
              <span className={cn("size-4 rounded-full", COLORS[color].swatch)} />
            </Swatch>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Icon</span>
          <label className="ml-auto flex h-7 w-44 items-center gap-1.5 rounded-md border px-2 focus-within:border-sky-500/70">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search icons"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none"
            />
          </label>
        </div>
        {/* Padded inside (and pulled out by as much), so a selected or focused icon's outline at the edge isn't clipped by the scrolling. */}
        <div className="-mx-1.5 grid h-64 min-h-20 grid-cols-9 content-start gap-1 overflow-y-auto p-1.5 [scrollbar-width:thin]">
          {!q && (
            <IconCell title="No icon" selected={!icon} onClick={() => onChange(null, color)}>
              <Ban className="size-4 text-muted-foreground" />
            </IconCell>
          )}
          {icons.length === 0 && <p className="col-span-9 py-3 text-center text-xs text-muted-foreground">No icons match "{query.trim()}".</p>}
          {icons.map(([name, Icon]) => (
            <IconCell key={name} title={name} selected={icon === name} onClick={() => onChange(name, color)}>
              <Icon className={cn("size-4", (color && COLORS[color]?.text) || "text-foreground/80")} />
            </IconCell>
          ))}
        </div>
      </div>
    </div>
  );
}

function Swatch({
  title,
  selected,
  onClick,
  children,
  className,
}: {
  title: string;
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        // Round focus ring (not the browser's square outline) when reached by keyboard.
        "flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-popover transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60",
        selected ? "ring-2 ring-sky-500" : "hover:ring-1 hover:ring-border",
        className,
      )}
    >
      {children}
    </button>
  );
}

function IconCell({
  title,
  selected,
  onClick,
  children,
}: {
  title: string;
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "flex aspect-square items-center justify-center rounded-md transition-colors",
        selected ? "bg-muted ring-1 ring-sky-500" : "hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}
