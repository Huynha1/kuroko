import { useEffect, useRef, useState } from "react";
import { useGlide } from "@/lib/glide";
import { ListGroupLabel, TinyButton as Tiny, Toggle } from "@/components/SettingsList";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Star, X } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import {
  moveModel,
  removeCustomModel,
  renameModel,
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
import type { ChatModel, GatewayModels } from "@/types";

/**
 * Settings → Claude → Models (like T3 Code's): star favourites, switch models on
 * or off, reorder with the arrows, and add custom model IDs (e.g. a gateway's).
 * The chat's model picker shows favourites first, then the others switched on.
 */
export function ModelSettings({ models }: { models: ChatModel[] | null }) {
  const state = useModelState(models);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  /** The model just starred: its star pops. */
  const [starred, setStarred] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useGlide(list);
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
    <div ref={list} className="mb-6 rounded-lg border text-sm">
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
            <ListGroupLabel>{section === "favorites" ? "Favourites" : section === "on" ? "Shown" : "Hidden from picker"}</ListGroupLabel>
            {list.map((m, i) =>
              editing === m.value ? (
                m.custom ? (
                  <CustomForm key={m.value} models={models} existing={m} onDone={() => setEditing(null)} />
                ) : (
                  <RenameForm key={m.value} models={models} model={m} onDone={() => setEditing(null)} />
                )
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
                  pop={starred === m.value}
                  onStar={() => {
                    setStarred(state.favorites.has(m.value) ? null : m.value);
                    toggleFavorite(models, m.value);
                  }}
                />
              ),
            )}
          </div>
        ),
      )}

      <GatewayList models={models} known={state.list.map((m) => m.value)} />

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
  pop,
  onStar,
}: {
  model: ChatModel & { custom?: boolean; renamed?: boolean };
  state: ModelState;
  models: ChatModel[];
  first: boolean;
  last: boolean;
  reorder: boolean;
  onEdit: () => void;
  pop: boolean;
  onStar: () => void;
}) {
  const fav = state.favorites.has(m.value);
  const on = state.shown.has(m.value) || fav;
  const isDefault = m.value === "default";
  return (
    <div data-glide={m.value} className={cn("group flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted/50", !on && "text-muted-foreground")}>
      <button
        onClick={onStar}
        title={fav ? "Remove from favourites" : "Add to favourites"}
        className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-muted"
      >
        <Star
          className={cn(
            "size-3.5 transition-colors duration-200",
            fav ? "fill-amber-400 text-amber-400" : "text-muted-foreground",
            fav && pop && "animate-[star-pop_420ms_ease-out]",
          )}
        />
      </button>
      {/* The name keeps its room (up to most of the row); a long ID is what gets cut. */}
      <span className="max-w-[60%] shrink-0 truncate">{m.displayName}</span>
      {!isDefault && m.value !== m.displayName && (
        <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={m.value}>
          {m.value}
        </span>
      )}
      {m.custom && <span className="shrink-0 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">custom</span>}
      {m.renamed && !m.custom && <span className="shrink-0 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">renamed</span>}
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
        <Tiny title={m.custom ? "Edit" : "Rename"} onClick={onEdit}>
          <Pencil className="size-3.5" />
        </Tiny>
        {m.custom && (
          <Tiny title="Remove" onClick={() => removeCustomModel(models, m.value)}>
            <X className="size-3.5" />
          </Tiny>
        )}
        <Toggle
          on={on}
          disabled={isDefault}
          onChange={(v) => setModelShown(models, m.value, v)}
          title={isDefault ? "Default always shows" : on ? "Hide from the picker" : "Show in the picker"}
        />
      </span>
    </div>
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


/** Renaming one of Claude Code's models (for the pickers only; the ID stays). Empty puts its own name back. */
function RenameForm({ models, model, onDone }: { models: ChatModel[]; model: ChatModel & { renamed?: boolean }; onDone: () => void }) {
  const own = models.find((m) => m.value === model.value);
  const [name, setName] = useState(model.renamed ? model.displayName : "");
  const save = () => {
    renameModel(models, model.value, name);
    onDone();
  };
  return (
    <div className="m-2 flex flex-wrap items-center gap-2 rounded-md border p-2.5">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" && onDone())}
        placeholder={own?.displayName ?? model.value}
        className="h-7 min-w-40 flex-1 rounded-md border bg-transparent px-2 text-sm outline-none focus:border-sky-500/70"
      />
      <span className="min-w-0 basis-full truncate font-mono text-[11px] text-muted-foreground" title={model.value}>
        {model.value} · leave empty for its own name
      </span>
      <div className="ml-auto flex gap-2">
        <button onClick={onDone} className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted">
          Cancel
        </button>
        <button onClick={save} className="rounded-md bg-sky-500/90 px-2.5 py-1 text-xs text-white hover:bg-sky-500">
          Save
        </button>
      </div>
    </div>
  );
}

/**
 * The gateway's own models (Portkey at work), when Claude Code goes through one:
 * Claude Code lists only its aliases, each mapped to one of them. Any can be added
 * as a custom model, then renamed with its pencil.
 */
function GatewayList({ models, known }: { models: ChatModel[]; known: string[] }) {
  const [result, setResult] = useState<GatewayModels | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    setError(null);
    daemon
      .gatewayModels()
      .then(setResult)
      .catch((err) => setError(errorText(err)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  if (!loading && !error && !result?.gateway) return null;

  // Not ones already in the list, nor ones Default / Opus / Sonnet / Haiku already use.
  const missing = (result?.models ?? []).filter((m) => !known.includes(m.id) && !(m.alias && known.includes(m.alias)));
  const add = (list: { id: string; name: string | null }[]) => {
    for (const m of list) {
      try {
        saveCustomModel(models, { value: m.id, displayName: m.name ?? "" });
      } catch {
        // already there
      }
    }
  };
  return (
    <div className="border-t px-3 py-2.5 text-xs">
      <div className="flex items-center gap-2">
        <span className="font-medium text-foreground">
          {result?.gateway ? `Models on ${result.gateway}` : "Your gateway's models"}
        </span>
        {loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
        <span className="flex-1" />
        {missing.length > 1 && (
          <button onClick={() => add(missing)} className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
            Add all
          </button>
        )}
        <button onClick={load} disabled={loading} className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
          Refresh
        </button>
      </div>
      {error && <p className="mt-1.5 text-red-400">Couldn't list the gateway's models: {error}</p>}
      {result?.error && (
        <p className="mt-1.5 text-muted-foreground" title={result.error}>
          The gateway won't list its models. The ones your Claude Code settings name are what Default, Opus, Sonnet
          and Haiku above already use.
        </p>
      )}
      {result?.gateway && !error && (
        missing.length === 0 ? (
          <p className="mt-1.5 text-muted-foreground">
            {result.error ? "Nothing more to add." : result.models.length ? "All of them are in the list above." : "The gateway didn't list any models."}
          </p>
        ) : (
          <ul className="mt-1.5 space-y-0.5">
            {missing.map((m) => (
              <li key={m.id} className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-muted/50">
                {m.name && <span className="shrink-0 text-sm">{m.name}</span>}
                <span className={cn("min-w-0 flex-1 truncate font-mono text-[11px]", m.name && "text-muted-foreground")} title={m.id}>
                  {m.id}
                </span>
                <button onClick={() => add([m])} className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 hover:bg-muted">
                  <Plus className="size-3" /> Add
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
