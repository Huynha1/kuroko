import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, X, Zap } from "lucide-react";
import { TinyButton as Tiny } from "@/components/SettingsList";
import { addPrompt, editPrompt, movePrompt, removePrompt, useQuickPrompts, type QuickPrompt } from "@/lib/quickPrompts";
import { cn } from "@/lib/utils";

/**
 * Settings → Prompts: the saved prompts the ⚡ button under the message box sends. Each chat
 * picks its own from the arrow beside the button.
 */
export function PromptsSettings() {
  const { prompts } = useQuickPrompts();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  return (
    <div className="rounded-lg border text-sm">
      {prompts.length === 0 && editing !== "new" && <p className="px-3 py-3 text-xs text-muted-foreground">None yet.</p>}
      {prompts.length > 0 && (
        <ul className="divide-y">
          {prompts.map((p, i) =>
            editing === p.id ? (
              <li key={p.id}>
                <PromptForm existing={p} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={p.id} className="flex items-start gap-3 px-3 py-2">
                <Zap className="mt-0.5 size-3.5 shrink-0 text-amber-300/90" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{p.name}</span>
                  <span className="line-clamp-2 text-xs whitespace-pre-line text-muted-foreground">{p.text}</span>
                </span>
                <span className="flex shrink-0 items-center gap-0.5">
                  <Tiny title="Move up" disabled={i === 0} onClick={() => movePrompt(p.id, -1)}>
                    <ArrowUp className="size-3.5" />
                  </Tiny>
                  <Tiny title="Move down" disabled={i === prompts.length - 1} onClick={() => movePrompt(p.id, 1)}>
                    <ArrowDown className="size-3.5" />
                  </Tiny>
                  <Tiny title="Edit" onClick={() => setEditing(p.id)}>
                    <Pencil className="size-3.5" />
                  </Tiny>
                  <Tiny title="Remove" onClick={() => removePrompt(p.id)}>
                    <X className="size-3.5" />
                  </Tiny>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {editing === "new" ? (
        <div className={cn(prompts.length > 0 && "border-t")}>
          <PromptForm onDone={() => setEditing(null)} />
        </div>
      ) : (
        <div className={cn("flex items-center px-3 py-2", prompts.length > 0 && "border-t")}>
          <button onClick={() => setEditing("new")} className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted">
            <Plus className="size-3.5" /> Add a prompt
          </button>
        </div>
      )}
    </div>
  );
}

function PromptForm({ existing, onDone }: { existing?: QuickPrompt; onDone: () => void }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [text, setText] = useState(existing?.text ?? "");
  const ok = name.trim() && text.trim();
  const save = () => {
    if (!ok) return;
    if (existing) editPrompt(existing.id, name.trim(), text.trim());
    else addPrompt(name.trim(), text.trim());
    onDone();
  };
  return (
    <form
      className="flex flex-col gap-2 px-3 py-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name, e.g. Start dev app"
        className="rounded-md border bg-transparent px-2 py-1 text-sm outline-none focus:border-ring"
      />
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.metaKey) save();
          if (e.key === "Escape") onDone();
        }}
        rows={4}
        placeholder="What it sends to Claude"
        className="resize-y rounded-md border bg-transparent px-2 py-1 text-sm outline-none focus:border-ring"
      />
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onDone} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
          Cancel
        </button>
        <button type="submit" disabled={!ok} className="rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-40">
          {existing ? "Save" : "Add"}
        </button>
      </div>
    </form>
  );
}
