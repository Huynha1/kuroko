// Which models the model pickers offer, in what order, and which are favourites
// (Settings → Claude → Models, like T3 Code's). Claude Code lists every model
// the account can use, a dozen or more; custom models (e.g. a gateway's
// "@bedrock-…/…" IDs) can be added by hand. Kept in this app: it only changes
// what the pickers show.

import { onSavedElsewhere } from "@/lib/savedElsewhere";
import { useSyncExternalStore } from "react";
import type { ChatModel } from "@/types";

const KEY = "kuroko.models";

export interface CustomModel {
  /** The model ID passed to Claude Code, e.g. "@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]". */
  value: string;
  displayName: string;
}

interface Saved {
  v: 2;
  /** Every model in the order chosen (unknown ones follow, sorted). */
  order: string[];
  /** Switched on: shown in the pickers. */
  shown: string[];
  favorites: string[];
  /** Every model there was when last saved: a model not in it is new. */
  known: string[];
  custom: CustomModel[];
  /** Names you gave models (any model, by ID), shown instead of their own. */
  names?: Record<string, string>;
}

/** Families in the order they're listed; others follow, A–Z. */
const FAMILIES = ["opus", "sonnet", "haiku"];
const ALL_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** "Opus 5.5" → family "opus", version [5, 5]. */
function parse(m: ChatModel): { family: string; version: number[] } {
  const match = /^(?:Claude\s+)?([A-Za-z]+)\s+([\d.]+)/.exec(m.displayName);
  if (!match) return { family: m.displayName.toLowerCase(), version: [] };
  return { family: match[1].toLowerCase(), version: match[2].split(".").map(Number) };
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** "Default" first, then by family (Opus, Sonnet, Haiku, others), newest first. */
export function sortModels(models: ChatModel[]): ChatModel[] {
  const rank = (f: string) => {
    const i = FAMILIES.indexOf(f);
    return i < 0 ? FAMILIES.length : i;
  };
  return [...models].sort((a, b) => {
    if (a.value === "default" || b.value === "default") return a.value === "default" ? -1 : 1;
    const pa = parse(a);
    const pb = parse(b);
    return rank(pa.family) - rank(pb.family) || pa.family.localeCompare(pb.family) || compareVersions(pa.version, pb.version);
  });
}

/** The newest model of each family. */
function newestPerFamily(models: ChatModel[]): Set<string> {
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const m of sortModels(models)) {
    if (m.value === "default") continue;
    const f = parse(m).family;
    if (!seen.has(f)) {
      seen.add(f);
      out.add(m.value);
    }
  }
  return out;
}

// ── Storage ─────────────────────────────────────────────────────────────────

const listeners = new Set<() => void>();
let saved: Saved | null = load();
onSavedElsewhere([KEY], () => {
  saved = load();
  listeners.forEach((l) => l());
});

function load(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Saved> & { shown?: string[]; known?: string[] };
    if (!s || !Array.isArray(s.shown) || !Array.isArray(s.known)) return null;
    // Version 1 had only the ticks: keep them.
    return {
      v: 2,
      order: Array.isArray(s.order) ? s.order : [],
      shown: s.shown,
      favorites: Array.isArray(s.favorites) ? s.favorites : [],
      known: s.known,
      custom: Array.isArray(s.custom) ? s.custom : [],
      names: s.names && typeof s.names === "object" ? s.names : {},
    };
  } catch {
    return null;
  }
}

function save(next: Saved | null) {
  saved = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // storage unavailable: the choice lasts until the app restarts
  }
  for (const l of listeners) l();
}

function useSaved(): Saved | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => saved,
  );
}

// ── Names ───────────────────────────────────────────────────────────────────

/** What a model is called: your name for it (Settings → Models), else its own. */
export function modelLabel(value: string, own?: string): string {
  return saved?.names?.[value] || own || value;
}

/** Your name for a model; empty puts its own name back. */
export function renameModel(models: ChatModel[], value: string, name: string) {
  change(models, (s) => {
    const names = { ...(s.names ?? {}) };
    if (name.trim()) names[value] = name.trim();
    else delete names[value];
    s.names = names;
  });
}

// ── The list ────────────────────────────────────────────────────────────────

/** A custom model as a picker entry; effort levels borrowed from the family its ID names (Opus, Sonnet…). */
function customEntry(c: CustomModel, builtIn: ChatModel[]): ChatModel {
  const family = FAMILIES.find((f) => c.value.toLowerCase().includes(f));
  const like = family && builtIn.find((m) => parse(m).family === family);
  return {
    value: c.value,
    displayName: c.displayName || c.value,
    description: c.value,
    efforts: like ? like.efforts : family === "haiku" ? [] : ALL_EFFORTS,
    supportsAutoMode: like ? like.supportsAutoMode : false,
    custom: true,
  } as ChatModel & { custom: true };
}

export interface ModelState {
  /** Every model (Claude Code's and custom), in the chosen order. */
  list: (ChatModel & { custom?: boolean; renamed?: boolean })[];
  shown: Set<string>;
  favorites: Set<string>;
  customised: boolean;
}

function stateOf(models: ChatModel[], s: Saved | null): ModelState {
  const all = [...models, ...(s?.custom ?? []).filter((c) => !models.some((m) => m.value === c.value)).map((c) => customEntry(c, models))];
  const sorted = sortModels(all);
  const pos = new Map((s?.order ?? []).map((v, i) => [v, i]));
  const list = [...sorted]
    .sort((a, b) => (pos.get(a.value) ?? Infinity) - (pos.get(b.value) ?? Infinity) || sorted.indexOf(a) - sorted.indexOf(b))
    .map((m) => {
      const yours = s?.names?.[m.value];
      return yours ? { ...m, displayName: yours, renamed: true } : m;
    });
  const newest = newestPerFamily(models);
  let shown: Set<string>;
  if (!s) shown = new Set(["default", ...newest]);
  else {
    const known = new Set(s.known);
    // A model released since the list was saved shows if it's the newest of its family.
    shown = new Set(["default", ...s.shown, ...[...newest].filter((v) => !known.has(v))]);
  }
  return { list, shown, favorites: new Set(s?.favorites ?? []), customised: !!s };
}

/** Saves a change, starting from what's shown now. */
function change(models: ChatModel[], edit: (s: Saved, state: ModelState) => void) {
  const state = stateOf(models, saved);
  const next: Saved = {
    v: 2,
    order: state.list.map((m) => m.value),
    shown: [...state.shown].filter((v) => v !== "default"),
    favorites: [...state.favorites],
    known: models.map((m) => m.value),
    custom: [...(saved?.custom ?? [])],
    names: { ...(saved?.names ?? {}) },
  };
  edit(next, state);
  save(next);
}

export function useModelState(models: ChatModel[] | null): ModelState | null {
  const s = useSaved();
  return models ? stateOf(models, s) : null;
}

/** Switches a model on or off. "Default" stays on. */
export function setModelShown(models: ChatModel[], value: string, show: boolean) {
  if (value === "default") return;
  change(models, (s) => {
    s.shown = show ? [...new Set([...s.shown, value])] : s.shown.filter((v) => v !== value);
    if (!show) s.favorites = s.favorites.filter((v) => v !== value);
  });
}

/** Switches every model off (except Default and favourites), or on. */
export function setAllShown(models: ChatModel[], show: boolean) {
  change(models, (s, state) => {
    s.shown = show ? state.list.map((m) => m.value).filter((v) => v !== "default") : s.favorites;
  });
}

/** Stars or unstars a model; a starred model is switched on too. */
export function toggleFavorite(models: ChatModel[], value: string) {
  change(models, (s) => {
    if (s.favorites.includes(value)) s.favorites = s.favorites.filter((v) => v !== value);
    else {
      s.favorites = [...s.favorites, value];
      if (value !== "default" && !s.shown.includes(value)) s.shown = [...s.shown, value];
    }
  });
}

/** Which group a model is listed in: favourites, the rest that are on, or hidden. */
export function sectionOf(state: ModelState, value: string): "favorites" | "on" | "hidden" {
  if (state.favorites.has(value)) return "favorites";
  return state.shown.has(value) ? "on" : "hidden";
}

/** Moves a model up or down among the others in its group. */
export function moveModel(models: ChatModel[], value: string, by: -1 | 1) {
  change(models, (s, state) => {
    const section = sectionOf(state, value);
    const group = state.list.map((m) => m.value).filter((v) => sectionOf(state, v) === section);
    const i = group.indexOf(value);
    const other = group[i + by];
    if (i < 0 || !other) return;
    const a = s.order.indexOf(value);
    const b = s.order.indexOf(other);
    [s.order[a], s.order[b]] = [s.order[b], s.order[a]];
  });
}

/** Adds (or, with `replace`, edits) a custom model; it's switched on. */
export function saveCustomModel(models: ChatModel[], model: CustomModel, replace?: string) {
  const value = model.value.trim();
  if (!value) throw new Error("Enter the model ID.");
  if (value !== replace && (models.some((m) => m.value === value) || saved?.custom.some((c) => c.value === value))) {
    throw new Error("That model is already in the list.");
  }
  change(models, (s) => {
    const entry = { value, displayName: model.displayName.trim() || value };
    if (replace) {
      s.custom = s.custom.map((c) => (c.value === replace ? entry : c));
      const rename = (list: string[]) => list.map((v) => (v === replace ? value : v));
      s.order = rename(s.order);
      s.shown = rename(s.shown);
      s.favorites = rename(s.favorites);
    } else {
      s.custom = [...s.custom, entry];
      s.shown = [...s.shown, value];
    }
  });
}

export function removeCustomModel(models: ChatModel[], value: string) {
  change(models, (s) => {
    s.custom = s.custom.filter((c) => c.value !== value);
    s.shown = s.shown.filter((v) => v !== value);
    s.favorites = s.favorites.filter((v) => v !== value);
    s.order = s.order.filter((v) => v !== value);
  });
}

/** Back to the newest of each family, sorted, no favourites. Custom models are kept. */
export function resetModels() {
  const custom = saved?.custom ?? [];
  // Your names for models are kept too.
  const names = saved?.names ?? {};
  save(
    custom.length || Object.keys(names).length
      ? { v: 2, order: [], shown: custom.map((c) => c.value), favorites: [], known: [], custom, names }
      : null,
  );
}

/**
 * The models a picker offers: favourites first, then the others switched on, in
 * the chosen order; plus `keep` (the one already chosen) so a choice never
 * vanishes from its own picker. `favorites` marks the starred ones.
 */
export function usePickerModels(models: ChatModel[] | null, keep: string | null): (ChatModel & { favorite?: boolean })[] | null {
  const state = useModelState(models);
  if (!state) return null;
  const on = state.list.filter((m) => state.shown.has(m.value) || state.favorites.has(m.value) || m.value === keep);
  return [
    ...on.filter((m) => state.favorites.has(m.value)).map((m) => ({ ...m, favorite: true })),
    ...on.filter((m) => !state.favorites.has(m.value)),
  ];
}
