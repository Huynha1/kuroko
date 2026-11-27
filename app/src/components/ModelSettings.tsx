import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Star, X } from "lucide-react";
import {
  moveModel,
  removeCustomModel,
  resetModels,
  saveCustomModel,
  sectionOf,
  setAllShown,
  setModelShown,
  toggleFavorite,
  useModelState,
  type ModelState,
} from "@/lib/modelList";
import { cn } from "@/lib/utils";
import type { ChatModel } from "@/types";

/**
 * Settings → Claude → Models (like T3 Code's): star favourites, switch models on
 * or off, reorder with the arrows, and add custom model IDs (e.g. a gateway's).
 * The chat's model picker shows favourites first, then the others switched on.
 */
export function ModelSettings({ models }: { models: ChatModel[] | null }) {
  const state = useModelState(models);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  if (!models || !state) return <p className="mb-6 text-xs text-muted-foreground">Loading models…</p>;

  const q = filter.trim().toLowerCase();
  const match = (m: ChatModel) => !q || m.displayName.toLowerCase().includes(q) || m.value.toLowerCase().includes(q);
  const groups = (["favorites", "on", "hidden"] as const).map((section) => ({
    section,
    list: state.list.filter((m) => sectionOf(state, m.value) === section && match(m)),
  }));
  const hidden = state.list.filter((m) => sectionOf(state, m.value) === "hidden").length;
  const anyOn = state.list.some((m) => m.value !== "default" && state.shown.has(m.value) && !state.favorites.has(m.value));

  return (
    <div className="mb-6 rounded-lg border text-sm">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter models"
          className="h-7 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm outline-none focus:border-sky-500/70"
        />
        <button
          onClick={() => setAllShown(models, !anyOn)}
          className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {anyOn ? "Disable all" : "Enable all"}
        </button>
        <span className="text-xs text-muted-foreground">
          {state.list.length} models · {state.favorites.size} favourite{state.favorites.size === 1 ? "" : "s"} · {hidden} hidden
        </span>
        <button
          onClick={() => setEditing("new")}
          className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
        >
          <Plus className="size-3.5" /> Custom model
        </button>
      </div>

      {editing === "new" && <CustomForm models={models} onDone={() => setEditing(null)} />}

      {groups.map(({ section, list }) =>
        list.length === 0 ? null : (
          <div key={section} className="px-1 py-1.5">
            <div className="px-2 pt-1 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {section === "favorites" ? "Favourites" : section === "on" ? "Shown" : "Hidden from picker"}
            </div>
            {list.map((m, i) =>
              editing === m.value ? (
                <CustomForm key={m.value} models={models} existing={m} onDone={() => setEditing(null)} />
              ) : (
                <ModelRow
                  key={m.value}
                  model={m}
                  state={state}
                  models={models}
                  first={i === 0}
                  last={i === list.length - 1}
                  reorder={section !== "hidden" && !q}
                  onEdit={() => setEditing(m.value)}
                />
              ),
            )}
          </div>
        ),
      )}

      <p className="border-t px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        The chat's model picker shows favourites first, then the other models that are switched on, in this order. A chat
        keeps its own model even if it's switched off here. A newly released model shows if it's the newest of its family.{" "}
        {state.customised && (
          <button className="text-foreground underline-offset-2 hover:underline" onClick={resetModels}>
            Reset to the newest of each
          </button>
        )}
      </p>
    </div>
  );
}

function ModelRow({
  model: m,
  state,
  models,
  first,
  last,
  reorder,
  onEdit,
}: {
  model: ChatModel & { custom?: boolean };
  state: ModelState;
  models: ChatModel[];
  first: boolean;
  last: boolean;
  reorder: boolean;
  onEdit: () => void;
}) {
  const fav = state.favorites.has(m.value);
  const on = state.shown.has(m.value) || fav;
  const isDefault = m.value === "default";
  return (
    <div className={cn("group flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted/50", !on && "text-muted-foreground")}>
      <button
        onClick={() => toggleFavorite(models, m.value)}
        title={fav ? "Remove from favourites" : "Add to favourites"}
        className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-muted"
      >
        <Star className={cn("size-3.5", fav ? "fill-amber-400 text-amber-400" : "text-muted-foreground")} />
      </button>
      {/* The name keeps its room (up to most of the row); a long ID is what gets cut. */}
      <span className="max-w-[60%] shrink-0 truncate">{m.displayName}</span>
      {!isDefault && m.value !== m.displayName && (
        <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={m.value}>
          {m.value}
        </span>
      )}
      {m.custom && <span className="shrink-0 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">custom</span>}
      <span className="ml-auto flex shrink-0 items-center gap-0.5">
        {reorder && (
          <>
            <Tiny title="Move up" disabled={first} onClick={() => moveModel(models, m.value, -1)}>
              <ArrowUp className="size-3.5" />
            </Tiny>
            <Tiny title="Move down" disabled={last} onClick={() => moveModel(models, m.value, 1)}>
              <ArrowDown className="size-3.5" />
            </Tiny>
          </>
        )}
        {m.custom && (
          <>
            <Tiny title="Edit" onClick={onEdit}>
              <Pencil className="size-3.5" />
            </Tiny>
            <Tiny title="Remove" onClick={() => removeCustomModel(models, m.value)}>
              <X className="size-3.5" />
            </Tiny>
          </>
        )}
        <button
          role="switch"
          aria-checked={on}
          disabled={isDefault}
          onClick={() => setModelShown(models, m.value, !on)}
          title={isDefault ? "Default always shows" : on ? "Hide from the picker" : "Show in the picker"}
          className={cn("relative ml-1 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50", on ? "bg-sky-500" : "bg-muted")}
        >
          <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform", on && "translate-x-4")} />
        </button>
      </span>
    </div>
  );
}

function Tiny({ title, disabled, onClick, children }: { title: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/** Adding or editing a custom model: its ID (as Claude Code takes it) and a name for the pickers. */
function CustomForm({ models, existing, onDone }: { models: ChatModel[]; existing?: ChatModel; onDone: () => void }) {
  const [value, setValue] = useState(existing?.value ?? "");
  const [name, setName] = useState(existing && existing.displayName !== existing.value ? existing.displayName : "");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    try {
      saveCustomModel(models, { value, displayName: name }, existing?.value);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const field = "h-7 rounded-md border bg-transparent px-2 text-sm outline-none focus:border-sky-500/70";
  return (
    <div className="m-2 space-y-2 rounded-md border p-2.5">
      <div className="flex flex-wrap gap-2">
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name, e.g. Opus 5.5 (1M context)"
          className={cn(field, "min-w-40 flex-1")}
        />
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="Model ID, e.g. @bedrock-eus2/us.anthropic.claude-opus-5-5[1m]"
          spellCheck={false}
          className={cn(field, "min-w-64 flex-[2] font-mono text-xs")}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Any ID Claude Code accepts as a model, such as a gateway's (Portkey, Bedrock). Effort levels follow the family named
        in the ID.
      </p>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted">
          Cancel
        </button>
        <button onClick={submit} className="rounded-md bg-sky-500/90 px-2.5 py-1 text-xs text-white hover:bg-sky-500">
          {existing ? "Save" : "Add"}
        </button>
      </div>
    </div>
  );
}
