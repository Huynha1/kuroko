import { useState } from "react";
import { Check, ChevronDown, Layers, Minus, Plus, Settings2, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import { ItemIcon } from "@/lib/appearance";
import { NO_PROJECT, isShown } from "@/lib/projectFilter";
import type { Project, ProjectFilter, Task } from "@/types";

/**
 * The sidebar's project filter: tick any projects (and "No project") to show
 * their tasks; everything ticked means no filter. Each project row also has
 * buttons on the right (new task, settings, remove), shown on hover.
 */
export function ProjectPicker({
  projects,
  tasks,
  value,
  onChange,
  onOpenProject,
  onNewTaskInProject,
  onNewProject,
  onProjectRemoved,
  onError,
}: {
  projects: Project[];
  tasks: Task[];
  value: ProjectFilter;
  onChange: (f: ProjectFilter) => void;
  onOpenProject: (id: string) => void;
  onNewTaskInProject: (id: string) => void;
  onNewProject: () => void;
  onProjectRemoved: (id: string) => void;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // Remove asks once: the first click arms it, the second removes.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const keys = [...projects.map((p) => p.id), NO_PROJECT];
  const shownCount = keys.filter((k) => isShown(value, k === NO_PROJECT ? null : k)).length;
  const allShown = shownCount === keys.length;

  /** Ticks or unticks one entry; ticking everything goes back to "no filter". */
  const toggle = (key: string) => {
    const current = value ?? keys;
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    onChange(keys.every((k) => next.includes(k)) ? null : next);
  };
  /** Only this entry (alt-click a row). */
  const only = (key: string) => onChange([key]);

  const onlyProject = shownCount === 1 ? projects.find((p) => isShown(value, p.id)) : undefined;
  const label = allShown
    ? "All"
    : shownCount === 0
      ? "None"
      : onlyProject
        ? onlyProject.title
        : shownCount === 1
          ? "No project"
          : `${shownCount} of ${keys.length}`;

  const then = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  const remove = async (p: Project) => {
    if (confirmingId !== p.id) return setConfirmingId(p.id);
    setConfirmingId(null);
    try {
      await daemon.removeProject(p.id);
      onProjectRemoved(p.id);
    } catch (err) {
      onError(errorText(err));
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setConfirmingId(null);
      }}
    >
      <PopoverTrigger asChild>
        <button
          title={`Filter by project (showing: ${label})`}
          className={cn(
            "relative flex h-full shrink-0 items-center gap-0.5 rounded-l-md border-r border-input px-2 text-xs transition-colors hover:bg-sidebar-accent",
            !allShown && "text-sky-400",
          )}
        >
          {onlyProject ? (
            <ItemIcon icon={onlyProject.icon} color={onlyProject.color} />
          ) : (
            <Layers className={cn("size-3.5 shrink-0", allShown ? "text-muted-foreground" : "text-sky-400")} />
          )}
          {!allShown && shownCount > 1 && <span className="tabular-nums">{shownCount}</span>}
          <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-0 p-1" sideOffset={6}>
        <Row
          checked={allShown ? true : shownCount === 0 ? false : "mixed"}
          onClick={() => onChange(allShown ? [] : null)}
        >
          <span className="text-muted-foreground">{allShown ? "Clear all" : "Select all"}</span>
        </Row>
        <div className="-mx-1 my-1 h-px shrink-0 bg-border" />

        {projects.map((p) => {
          const count = tasks.filter((t) => t.projectId === p.id).length;
          const confirming = confirmingId === p.id;
          return (
            <Row
              key={p.id}
              checked={isShown(value, p.id)}
              onClick={(e) => (e.altKey ? only(p.id) : toggle(p.id))}
              title="Click to show or hide. ⌥-click to show only this project."
              actions={
                <>
                  <RowButton title="New task in this project" onClick={then(() => onNewTaskInProject(p.id))}>
                    <Plus className="size-3.5" />
                  </RowButton>
                  <RowButton title="Project instructions and settings" onClick={then(() => onOpenProject(p.id))}>
                    <Settings2 className="size-3.5" />
                  </RowButton>
                  <RowButton
                    title={
                      count > 0
                        ? `Has ${count} task${count === 1 ? "" : "s"}: delete or move them out first`
                        : confirming
                          ? "Click again to remove (the folder stays on disk)"
                          : "Remove project (the folder stays on disk)"
                    }
                    disabled={count > 0}
                    destructive
                    onClick={() => void remove(p)}
                  >
                    {confirming ? <span className="px-1 text-[11px] font-medium text-destructive">Remove?</span> : <Trash2 className="size-3.5" />}
                  </RowButton>
                </>
              }
              keepActionsVisible={confirming}
            >
              <ItemIcon icon={p.icon} color={p.color} />
              <span className="truncate">{p.title}</span>
              {count > 0 && <Count>{count}</Count>}
            </Row>
          );
        })}
        <Row
          checked={isShown(value, null)}
          onClick={(e) => (e.altKey ? only(NO_PROJECT) : toggle(NO_PROJECT))}
          title="Tasks that aren't in a project. ⌥-click to show only these."
        >
          <span className="flex size-3.5 shrink-0" />
          <span className="truncate text-muted-foreground">No project</span>
          {tasks.some((t) => !t.projectId) && <Count>{tasks.filter((t) => !t.projectId).length}</Count>}
        </Row>

        <div className="-mx-1 my-1 h-px shrink-0 bg-border" />
        <Row onClick={then(onNewProject)}>
          <span className="flex size-4 shrink-0 items-center justify-center">
            <Plus className="size-3.5 text-muted-foreground" />
          </span>
          New project…
        </Row>
      </PopoverContent>
    </Popover>
  );
}

function Row({
  checked,
  onClick,
  title,
  actions,
  keepActionsVisible,
  children,
}: {
  /** Shows a checkbox on the left; "mixed" for the partly-ticked "Select all". */
  checked?: boolean | "mixed";
  onClick: (e: React.MouseEvent | React.KeyboardEvent) => void;
  title?: string;
  actions?: React.ReactNode;
  keepActionsVisible?: boolean;
  children: React.ReactNode;
}) {
  const isCheckbox = checked !== undefined;
  return (
    <div
      role={isCheckbox ? "checkbox" : "button"}
      aria-checked={isCheckbox ? checked : undefined}
      tabIndex={0}
      title={title}
      onClick={onClick}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick(e))}
      className="group relative flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
    >
      {isCheckbox && (
        <span
          className={cn(
            "flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
            checked ? "border-sky-500 bg-sky-500 text-white" : "border-input",
          )}
        >
          {checked === "mixed" ? <Minus className="size-3" /> : checked ? <Check className="size-3" /> : null}
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">{children}</span>
      {actions && (
        <span
          className={cn(
            "pointer-events-none absolute inset-y-0 right-1 flex items-center gap-0.5 rounded-r-md bg-accent pl-1 opacity-0 transition-opacity duration-150",
            "group-hover:pointer-events-auto group-hover:opacity-100 group-focus-visible:pointer-events-auto group-focus-visible:opacity-100",
            keepActionsVisible && "pointer-events-auto opacity-100",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {actions}
        </span>
      )}
    </div>
  );
}

function Count({ children }: { children: React.ReactNode }) {
  return <span className="ml-auto pl-2 text-xs text-muted-foreground tabular-nums group-hover:hidden">{children}</span>;
}

function RowButton({
  title,
  onClick,
  disabled,
  destructive,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      // aria-disabled rather than disabled, so the tooltip still explains why.
      aria-disabled={disabled}
      onClick={() => !disabled && onClick()}
      className={cn(
        "flex h-6 min-w-6 items-center justify-center rounded text-muted-foreground transition-colors",
        disabled ? "cursor-not-allowed opacity-40" : "hover:bg-background hover:text-foreground",
        destructive && !disabled && "hover:text-destructive",
      )}
    >
      {children}
    </button>
  );
}
