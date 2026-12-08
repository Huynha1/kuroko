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
  const gw = useGateway();
  if (!models || !state) return <p className="mb-6 text-xs text-muted-foreground">Loading models…</p>;

  const q = filter.trim().toLowerCase();
  const match = (m: ChatModel) => !q || m.displayName.toLowerCase().includes(q) || m.value.toLowerCase().includes(q);
  const groups = (["favorites", "on", "hidden"] as const).map((section) => ({
    section,
    list: state.list.filter((m) => sectionOf(state, m.value) === section && match(m)),
  }));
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
        <button
          onClick={() => setEditing("new")}
          className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
        >
          <Plus className="size-3.5" /> Custom model
        </button>
      </div>

      <GatewayBanner gw={gw} />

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
                  <RenameForm
                    key={m.value}
                    models={models}
                    model={m}
                    runs={gw.result?.gateway ? gatewayIdOf(gw.result, m.value).id : null}
                    onDone={() => setEditing(null)}
                  />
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
                  onGateway={gw.result?.gateway ? gatewayIdOf(gw.result, m.value) : null}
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

      <GatewayMore gw={gw} models={models} known={state.list.map((m) => m.value)} />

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
  onGateway,
  pop,
  onStar,
}: {
  /** Through a gateway: what this entry runs there (null when not going through one). */
  onGateway: GatewayId | null;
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
      {onGateway?.id ? (
        <span
          className="min-w-0 truncate font-mono text-[11px] text-muted-foreground select-text"
          title={`Runs ${onGateway.id} on the gateway\n(${onGateway.setting}${onGateway.via ? ` = ${onGateway.via}` : ""}${onGateway.inherited ? ", same as Opus" : ""}${onGateway.managed ? ", set by your organisation" : ""})`}
        >
          {onGateway.id}
        </span>
      ) : (
        !isDefault &&
        m.value !== m.displayName && (
          <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={m.value}>
            {m.value}
          </span>
        )
      )}
      {onGateway?.inherited && <span className="shrink-0 text-[10px] text-muted-foreground">same as Opus</span>}
      {onGateway?.via && <span className="shrink-0 text-[10px] text-muted-foreground">via {onGateway.via}</span>}
      {onGateway?.managed && (
        <span
          className="shrink-0 rounded bg-violet-500/10 px-1.5 text-[10px] text-violet-300"
          title={`${onGateway.setting} is set by your organisation (a managed Claude Code profile on this Mac), so ~/.claude/settings.json can't change it.`}
        >
          set by your organisation
        </span>
      )}
      {onGateway && !onGateway.id && on && !m.custom && (
        <span
          className="shrink-0 rounded bg-amber-500/10 px-1.5 text-[10px] text-amber-400/90"
          title={`Not set: this sends "${m.value}" to the gateway, which may not know it. Add ${onGateway.setting} to "env" in ~/.claude/settings.json.`}
        >
          not set on gateway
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
function RenameForm({
  models,
  model,
  runs,
  onDone,
}: {
  models: ChatModel[];
  model: ChatModel & { renamed?: boolean };
  /** Through a gateway: the full model it runs there, shown under the name. */
  runs: string | null;
  onDone: () => void;
}) {
  const own = models.find((m) => m.value === model.value);
  // Starts with the name as shown (selected, to type over), yours or its own.
  const [name, setName] = useState(model.displayName);
  const save = () => {
    // Its own name again (or empty): back to its own, not saved as yours.
    renameModel(models, model.value, name.trim() === (own?.displayName ?? "") ? "" : name);
    onDone();
  };
  // In the row itself, the same height as the row it replaces: nothing around it moves.
  return (
    <div data-glide={model.value} className="flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1">
      <span className="flex size-6 shrink-0 items-center justify-center">
        <Pencil className="size-3.5 text-sky-400" />
      </span>
      {/* Exactly as wide as its text (an invisible copy sizes it), and its text sits where the
          name was: the box's padding hangs out either side. So the ID beside it barely moves (a few pixels, for the caret). */}
      <span className="-mr-[5px] -ml-[7px] inline-grid max-w-[60%] shrink-0 *:col-start-1 *:row-start-1">
        <span aria-hidden className="invisible overflow-hidden pr-[9px] pl-[7px] text-sm whitespace-pre">
          {name || own?.displayName || model.value}
        </span>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" && onDone())}
          onFocus={(e) => e.currentTarget.select()}
          placeholder={own?.displayName ?? model.value}
          // Without this an input keeps a width of its own (about 20 characters).
          size={1}
          className="h-6 w-full min-w-0 rounded border border-sky-500/60 bg-transparent px-1.5 text-sm outline-none duration-150 animate-in fade-in-0"
        />
      </span>
      <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground select-text" title={runs ?? model.value}>
        {runs ?? model.value}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1 duration-150 animate-in fade-in-0">
        <button onClick={onDone} className="h-6 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
          Cancel
        </button>
        <button onClick={save} className="h-6 rounded-md bg-sky-500/90 px-2 text-xs text-white hover:bg-sky-500">
          Save
        </button>
      </span>
    </div>
  );
}

/** The model setting (in Claude Code's settings "env") that decides what a list entry runs. */
function settingFor(value: string): string {
  return value === "default" ? "ANTHROPIC_MODEL" : `ANTHROPIC_DEFAULT_${value.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_MODEL`;
}

/** What a list entry runs on the gateway: the full ID, or null when it isn't set. */
interface GatewayId {
  id: string | null;
  setting: string;
  /** Default with no setting of its own runs what Opus does. */
  inherited: boolean;
  /** The setting names a short name ("sonnet"), followed to the model it means. */
  via: string | null;
  /** Set by the organisation (managed settings or an MDM profile): the user's own doesn't apply. */
  managed: boolean;
}

export function gatewayIdOf(result: GatewayModels, value: string): GatewayId {
  const { mapping } = result;
  const setting = settingFor(value);
  const own = mapping[setting];
  const id = own ?? (value === "default" ? mapping[settingFor("opus")] : undefined) ?? null;
  return {
    id,
    setting,
    inherited: value === "default" && !own && !!id,
    via: result.aliases?.[setting] ?? null,
    managed: !!result.managed?.includes(setting),
  };
}

/** "api.portkey.ai" → "Portkey"; any other host as it is. */
function gatewayName(host: string): string {
  return /portkey/i.test(host) ? "Portkey" : host;
}

type Gateway = ReturnType<typeof useGateway>;

/** Whether Claude Code goes through a gateway (Portkey at work), and what each model runs there. */
function useGateway() {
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
  return { result, error, loading, load };
}

/** Under the toolbar, when going through a gateway: which one, and what background jobs run. */
function GatewayBanner({ gw }: { gw: Gateway }) {
  const { result, error, loading, load } = gw;
  if (!result?.gateway && !error) return null;
  const background = result?.mapping.ANTHROPIC_SMALL_FAST_MODEL ?? null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-sky-500/[0.06] px-3 py-2 text-xs">
      <span className="size-1.5 shrink-0 rounded-full bg-sky-400" />
      {result?.gateway ? (
        <>
          <span className="text-foreground">
            Through <span className="font-medium">{gatewayName(result.gateway)}</span>
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">{result.gateway}</span>
          <span className="text-muted-foreground">· the ID next to each model is what it runs there</span>
        </>
      ) : (
        <span className="text-red-400">Couldn't read the gateway's models: {error}</span>
      )}
      <span className="flex-1" />
      {loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      <button onClick={load} disabled={loading} className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
        Refresh
      </button>
      {background && (
        <span className="flex basis-full items-center gap-2 pl-3.5 text-muted-foreground" title="Claude Code's quick background jobs (ANTHROPIC_SMALL_FAST_MODEL)">
          Background jobs
          <span className="min-w-0 truncate font-mono text-[11px] select-text">{background}</span>
        </span>
      )}
    </div>
  );
}

/** Other models the gateway lists, to add as custom models. */
function GatewayMore({ gw, models, known }: { gw: Gateway; models: ChatModel[]; known: string[] }) {
  const result = gw.result;
  if (!result?.gateway) return null;
  const mappedIds = new Set(Object.values(result.mapping));
  const others = result.models.filter((m) => !known.includes(m.id) && !mappedIds.has(m.id));
  if (!others.length) return null;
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
    <div className="px-1 py-1.5">
      <div className="flex items-center gap-2 pr-2">
        <ListGroupLabel>More on {gatewayName(result.gateway)}</ListGroupLabel>
        <span className="flex-1" />
        {others.length > 1 && (
          <button onClick={() => add(others)} className="rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
            Add all
          </button>
        )}
      </div>
      {others.map((m) => (
        <div key={m.id} className="flex items-center gap-2 rounded-md px-2 py-1 text-muted-foreground hover:bg-muted/50">
          <span className="flex size-6 shrink-0 items-center justify-center">
            <Plus className="size-3.5" />
          </span>
          {m.name && <span className="max-w-[60%] shrink-0 truncate">{m.name}</span>}
          <span className="min-w-0 truncate font-mono text-[11px]" title={m.id}>
            {m.id}
          </span>
          <span className="ml-auto shrink-0">
            <button onClick={() => add([m])} className="rounded-md border px-2 py-0.5 text-xs hover:bg-muted hover:text-foreground">
              Add
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
