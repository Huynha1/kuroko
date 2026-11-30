import { useEffect, useRef, useState } from "react";
import { useGlide } from "@/lib/glide";
import { ListGroupLabel, TinyButton as Tiny, Toggle } from "@/components/SettingsList";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Star, X } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import {
  modelLabel,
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

/** The model setting (in Claude Code's settings "env") that decides what a list entry runs. */
function settingFor(value: string): string {
  return value === "default" ? "ANTHROPIC_MODEL" : `ANTHROPIC_DEFAULT_${value.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_MODEL`;
}

/**
 * When Claude Code goes through a gateway (Portkey at work): what each model in the
 * list above actually runs there, in full ("@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]"),
 * and which aren't set up. Plus any other models the gateway lists, to add.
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

  const mapping = result?.mapping ?? {};
  // Claude Code's own entries (Default, Opus, Sonnet…), not custom ones: those are gateway IDs already.
  const rows = models.map((m) => {
    const setting = settingFor(m.value);
    // Default without its own setting runs whatever Claude Code picks (Opus).
    const id = mapping[setting] ?? (m.value === "default" ? mapping[settingFor("opus")] : undefined);
    return { model: m, setting, id: id ?? null, inherited: m.value === "default" && !mapping[setting] && !!id };
  });
  const background = mapping.ANTHROPIC_SMALL_FAST_MODEL ?? null;
  const mappedIds = new Set(Object.values(mapping));
  const others = (result?.models ?? []).filter((m) => !known.includes(m.id) && !mappedIds.has(m.id));
  const add = (list: { id: string; name: string | null }[]) => {
    for (const m of list) {
      try {
        saveCustomModel(models, { value: m.id, displayName: m.name ?? "" });
      } catch {
        // already there
      }
    }
  };
  const idCell = (id: string | null, setting: string, note?: string) =>
    id ? (
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/85 select-text" title={`${id}\n(${setting})`}>
        {id}
        {note && <span className="ml-2 font-sans text-muted-foreground">{note}</span>}
      </span>
    ) : (
      <span className="min-w-0 flex-1 truncate text-amber-400/90" title={`Not set: add ${setting} to "env" in ~/.claude/settings.json`}>
        Not set up
      </span>
    );

  return (
    <div className="border-t px-3 py-2.5 text-xs">
      <div className="flex items-center gap-2">
        <span className="font-medium text-foreground">On {result?.gateway ?? "your gateway"}</span>
        {loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
        <span className="flex-1" />
        <button onClick={load} disabled={loading} className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
          Refresh
        </button>
      </div>
      {error && <p className="mt-1.5 text-red-400">Couldn't read the gateway's models: {error}</p>}
      {result?.gateway && (
        <>
          <p className="mt-0.5 text-muted-foreground">The model each one above runs on the gateway.</p>
          <ul className="mt-1.5 space-y-0.5">
            {rows.map(({ model, setting, id, inherited }) => (
              <li key={model.value} className="flex items-center gap-3 rounded-md px-1 py-0.5 hover:bg-muted/50">
                <span className="w-40 shrink-0 truncate text-sm">
                  {model.value === "default" ? "Default" : modelLabel(model.value, model.displayName)}
                </span>
                {idCell(id, setting, inherited ? "same as Opus" : undefined)}
              </li>
            ))}
            {background && (
              <li className="flex items-center gap-3 rounded-md px-1 py-0.5 hover:bg-muted/50">
                <span className="w-40 shrink-0 truncate text-sm" title="Claude Code's quick background jobs">
                  Background jobs
                </span>
                {idCell(background, "ANTHROPIC_SMALL_FAST_MODEL")}
              </li>
            )}
          </ul>
          {rows.some((r) => !r.id) && (
            <p className="mt-1.5 text-muted-foreground">
              Models not set up send their own name to the gateway, which may not know it. Set them in{" "}
              <code className="font-mono text-[11px]">~/.claude/settings.json</code>.
            </p>
          )}
          {others.length > 0 && (
            <div className="mt-3">
              <div className="flex items-center gap-2">
                <span className="font-medium text-foreground">More on the gateway</span>
                <span className="flex-1" />
                {others.length > 1 && (
                  <button onClick={() => add(others)} className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                    Add all
                  </button>
                )}
              </div>
              <ul className="mt-1 space-y-0.5">
                {others.map((m) => (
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
            </div>
          )}
        </>
      )}
    </div>
  );
}
