import { useMemo, useRef, useState } from "react";
import { useGlide } from "@/lib/glide";
import { leaveAnimation, useLeaving } from "@/lib/leaving";
import { ArrowDown, ArrowUp, Pencil, Plus, Star, X } from "lucide-react";
import { TinyButton as Tiny } from "@/components/SettingsList";
import { addFavorite, editFavorite, moveFavorite, removeFavorite, useFavorites, type Favorite } from "@/lib/favorites";
import { normalizeUrl } from "@/components/BrowserView";
import { cn } from "@/lib/utils";
import { SiteIcon } from "@/components/SiteIcon";

/**
 * Settings → Browser → Favourites: the sites on every new browser tab, in every task.
 * Add, rename, re-address, reorder and remove them (the ☆ in a tab's address bar
 * adds the page it's on).
 */
export function FavoritesSettings() {
  const saved = useFavorites();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  // Reordered rows glide to their new place; a removed one fades and closes up (as in the sidebar).
  const list = useRef<HTMLUListElement>(null);
  useGlide(list);
  const { items: favorites, leaving } = useLeaving(useMemo(() => saved.map((f) => ({ ...f, id: f.url })), [saved]));
  return (
    <div className="rounded-lg border text-sm">
      {favorites.length === 0 && editing !== "new" && (
        <p className="px-3 py-3 text-xs text-muted-foreground">
          None yet. Star a page with ☆ in a browser tab's address bar, or add one here.
        </p>
      )}
      {favorites.length > 0 && (
        <ul ref={list} className="divide-y">
          {favorites.map((f, i) =>
            editing === f.url ? (
              <li key={f.url}>
                <FavoriteForm existing={f} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li
                key={f.url}
                data-glide={f.url}
                ref={leaving.has(f.url) ? leaveAnimation : undefined}
                className={cn("group flex items-center gap-3 bg-background px-3 py-2", leaving.has(f.url) && "pointer-events-none")}
              >
                <SiteIcon url={f.url} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{f.title}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground" title={f.url}>
                    {f.url}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-0.5">
                  <Tiny title="Move up" disabled={i === 0} onClick={() => moveFavorite(f.url, -1)}>
                    <ArrowUp className="size-3.5" />
                  </Tiny>
                  <Tiny title="Move down" disabled={i === favorites.length - 1} onClick={() => moveFavorite(f.url, 1)}>
                    <ArrowDown className="size-3.5" />
                  </Tiny>
                  <Tiny title="Edit" onClick={() => setEditing(f.url)}>
                    <Pencil className="size-3.5" />
                  </Tiny>
                  <Tiny title="Remove" onClick={() => removeFavorite(f.url)}>
                    <X className="size-3.5" />
                  </Tiny>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {editing === "new" ? (
        <div className={cn(favorites.length > 0 && "border-t")}>
          <FavoriteForm onDone={() => setEditing(null)} />
        </div>
      ) : (
        <div className={cn("flex items-center px-3 py-2", favorites.length > 0 && "border-t")}>
          <button
            onClick={() => setEditing("new")}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
          >
            <Plus className="size-3.5" /> Add a favourite
          </button>
          <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
            <Star className="size-3" /> also from a tab's address bar
          </span>
        </div>
      )}
    </div>
  );
}

/** Adding a favourite, or changing one's name and address. */
function FavoriteForm({ existing, onDone }: { existing?: Favorite; onDone: () => void }) {
  const [title, setTitle] = useState(existing?.title ?? "");
  const [url, setUrl] = useState(existing?.url ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    // Typed like the address bar: "github.com" → https://github.com, "4100" → localhost:4100.
    const address = normalizeUrl(url);
    if (!address || !/^https?:\/\//.test(address) || address.includes("google.com/search")) {
      setError("Enter a web address, like github.com.");
      return;
    }
    if (existing) editFavorite(existing.url, { url: address, title });
    else addFavorite(address, title);
    onDone();
  };
  const field = "h-7 rounded-md border bg-transparent px-2 text-sm outline-none focus:border-sky-500/70";
  return (
    <div className="space-y-2 p-2.5">
      <div className="flex flex-wrap gap-2">
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" && onDone())}
          placeholder="Name, e.g. Vercel"
          className={cn(field, "min-w-36 flex-1")}
        />
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" && onDone())}
          placeholder="Address, e.g. vercel.com/dashboard"
          spellCheck={false}
          className={cn(field, "min-w-56 flex-[2] font-mono text-xs")}
        />
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onDone} className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted">
          Cancel
        </button>
        <button onClick={save} className="rounded-md bg-sky-500/90 px-2.5 py-1 text-xs text-white hover:bg-sky-500">
          {existing ? "Save" : "Add"}
        </button>
      </div>
    </div>
  );
}
