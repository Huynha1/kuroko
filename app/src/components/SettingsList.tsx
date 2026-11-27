import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

// Pieces shared by Settings' lists (Models, Status line segments), so they look
// and move the same: grouped rows, small icon buttons, and an on/off switch.

/** A group's heading inside a list card, e.g. "Shown" / "Hidden". */
export function ListGroupLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-2 pt-1 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{children}</div>;
}

/** An on/off switch (sky when on). */
export function Toggle({
  on,
  onChange,
  disabled,
  title,
  label,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  title?: string;
  label?: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      title={title}
      className={cn("relative ml-1 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50", on ? "bg-sky-500" : "bg-muted")}
    >
      <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform", on && "translate-x-4")} />
    </button>
  );
}

/** A small square icon button (reorder arrows, edit, remove). */
export function TinyButton({
  title,
  disabled,
  onClick,
  children,
}: {
  title: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}

export function ChoiceRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap rounded-md border p-0.5">
        {options.map(([v, text]) => (
          <button
            key={v}
            onClick={() => onChange(v)}
            className={cn(
              "rounded px-2.5 py-1 text-xs transition-colors",
              v === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A small segmented control: one of a few options. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex w-fit rounded-md border p-0.5">
      {options.map(([v, text]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={cn(
            "rounded px-2.5 py-1 text-xs transition-colors",
            v === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** A text setting, saved when you leave the field or press Enter (not on every key). */
export function TextRow({ label, value, placeholder, onSave }: { label: string; value: string; placeholder?: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const save = () => draft.trim() !== value && onSave(draft.trim());
  return (
    <div className="flex items-center gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <input
        value={draft}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
        className="min-w-0 flex-1 rounded-md border bg-transparent px-2 py-1 font-mono text-xs outline-none focus:border-sky-500/70"
      />
    </div>
  );
}

export function NumberRow({
  label,
  value,
  min,
  max,
  prefix,
  suffix,
  note,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  prefix?: string;
  suffix?: string;
  note?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 pt-1 text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-sm">
          {prefix}
          <input
            type="number"
            value={value}
            min={min}
            max={max}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
            }}
            className="w-20 rounded-md border bg-transparent px-2 py-1 text-sm tabular-nums outline-none focus:border-sky-500/70"
          />
          {suffix && <span className="text-muted-foreground">{suffix}</span>}
        </div>
        {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
      </div>
    </div>
  );
}
