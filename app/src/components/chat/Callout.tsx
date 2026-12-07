import { useState, type ReactNode } from "react";
import { AlertTriangle, Bug, Check, CheckCircle2, ChevronRight, ClipboardList, Flame, HelpCircle, Info, List, Pencil, Quote, X, Zap, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// Obsidian's callout types (and their other names), with its icons and colours.
const KINDS: { names: string[]; icon: LucideIcon; tone: string }[] = [
  { names: ["note"], icon: Pencil, tone: "border-sky-400/60 bg-sky-400/10 text-sky-300" },
  { names: ["abstract", "summary", "tldr"], icon: ClipboardList, tone: "border-teal-400/60 bg-teal-400/10 text-teal-300" },
  { names: ["info"], icon: Info, tone: "border-sky-400/60 bg-sky-400/10 text-sky-300" },
  { names: ["todo"], icon: CheckCircle2, tone: "border-sky-400/60 bg-sky-400/10 text-sky-300" },
  { names: ["tip", "hint", "important"], icon: Flame, tone: "border-cyan-400/60 bg-cyan-400/10 text-cyan-300" },
  { names: ["success", "check", "done"], icon: Check, tone: "border-emerald-400/60 bg-emerald-400/10 text-emerald-300" },
  { names: ["question", "help", "faq"], icon: HelpCircle, tone: "border-amber-400/60 bg-amber-400/10 text-amber-300" },
  { names: ["warning", "caution", "attention"], icon: AlertTriangle, tone: "border-orange-400/60 bg-orange-400/10 text-orange-300" },
  { names: ["failure", "fail", "missing"], icon: X, tone: "border-red-400/60 bg-red-400/10 text-red-300" },
  { names: ["danger", "error"], icon: Zap, tone: "border-red-400/60 bg-red-400/10 text-red-300" },
  { names: ["bug"], icon: Bug, tone: "border-red-400/60 bg-red-400/10 text-red-300" },
  { names: ["example"], icon: List, tone: "border-violet-400/60 bg-violet-400/10 text-violet-300" },
  { names: ["quote", "cite"], icon: Quote, tone: "border-zinc-400/60 bg-zinc-400/10 text-zinc-300" },
];

/** An Obsidian callout ("> [!warning] Title"); "-" starts folded, "+" open but foldable. */
export function Callout({ type, title, fold, children }: { type: string; title: string; fold?: string; children?: ReactNode }) {
  // An unknown type looks like a note, as in Obsidian.
  const kind = KINDS.find((k) => k.names.includes(type)) ?? KINDS[0];
  const [open, setOpen] = useState(fold !== "-");
  const Icon = kind.icon;
  const [border, bg, text] = kind.tone.split(" ");
  const head = (
    <>
      <Icon className="size-4 shrink-0" />
      <span className="font-semibold">{title}</span>
      {fold && <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />}
    </>
  );
  return (
    <div className={cn("my-3 rounded-md border-l-2 px-3 py-2", border, bg)}>
      {fold ? (
        <button type="button" onClick={() => setOpen((o) => !o)} className={cn("flex items-center gap-2 text-left", text)} aria-expanded={open}>
          {head}
        </button>
      ) : (
        <div className={cn("flex items-center gap-2", text)}>{head}</div>
      )}
      {open && children && <div className="mt-1 text-foreground/90 [&>*:last-child]:mb-0 [&>p]:my-1">{children}</div>}
    </div>
  );
}
