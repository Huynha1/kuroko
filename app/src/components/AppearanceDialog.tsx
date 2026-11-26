import { useRef } from "react";
import { Ban, Layers, MessageSquare, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { COLORS, ICONS, ItemIcon } from "@/lib/appearance";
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
      <PopoverContent align="start" className="w-80">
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
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">Colour</div>
        {/* Ten per row in hue order; "no colour" ends the neutrals row. */}
        <div className="grid grid-cols-10 justify-items-center gap-y-1.5">
          {Object.entries(COLORS).map(([name, c]) => (
            <Swatch key={name} title={c.label} selected={color === name} onClick={() => onChange(icon, name)}>
              <span className={cn("size-4 rounded-full", c.swatch)} />
            </Swatch>
          ))}
          <Swatch title="No colour" selected={!color} onClick={() => onChange(icon, null)}>
            <Ban className="size-3.5 text-muted-foreground" />
          </Swatch>
        </div>
      </div>
      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">Icon</div>
        <div className="grid grid-cols-9 gap-1">
          <IconCell title="No icon" selected={!icon} onClick={() => onChange(null, color)}>
            <Ban className="size-4 text-muted-foreground" />
          </IconCell>
          {Object.entries(ICONS).map(([name, Icon]) => (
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
        "flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-popover transition-shadow",
        selected ? "ring-2 ring-sky-500" : "hover:ring-1 hover:ring-border",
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
