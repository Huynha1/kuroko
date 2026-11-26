// Icons and colours for projects and tasks. The daemon stores only the names;
// the classes are written out in full so Tailwind includes them.
import {
  BarChart3,
  Bell,
  Book,
  Bookmark,
  Box,
  Bug,
  Calendar,
  Clock,
  Cloud,
  Code,
  Coffee,
  CreditCard,
  Database,
  FileText,
  Flag,
  Flame,
  Folder,
  GitBranch,
  Globe,
  Hammer,
  Heart,
  Image,
  Layers,
  Leaf,
  Lightbulb,
  Lock,
  MessageSquare,
  Moon,
  Package,
  Palette,
  Rocket,
  Server,
  Shield,
  ShoppingCart,
  Sparkles,
  Star,
  Sun,
  Target,
  Terminal,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const ICONS: Record<string, LucideIcon> = {
  rocket: Rocket,
  bug: Bug,
  sparkles: Sparkles,
  zap: Zap,
  flame: Flame,
  star: Star,
  heart: Heart,
  flag: Flag,
  bookmark: Bookmark,
  target: Target,
  lightbulb: Lightbulb,
  wrench: Wrench,
  hammer: Hammer,
  shield: Shield,
  lock: Lock,
  database: Database,
  server: Server,
  cloud: Cloud,
  globe: Globe,
  code: Code,
  terminal: Terminal,
  "git-branch": GitBranch,
  package: Package,
  box: Box,
  layers: Layers,
  folder: Folder,
  "file-text": FileText,
  book: Book,
  "message-square": MessageSquare,
  users: Users,
  calendar: Calendar,
  clock: Clock,
  bell: Bell,
  chart: BarChart3,
  "credit-card": CreditCard,
  cart: ShoppingCart,
  palette: Palette,
  image: Image,
  coffee: Coffee,
  leaf: Leaf,
  moon: Moon,
  sun: Sun,
};

/** Colour name → icon (text) class and swatch (background) class. */
// Order is the swatch order: around the colour wheel (red → rose), then neutrals.
// Existing names keep their meaning (stored values); new ones are only added.
export const COLORS: Record<string, { text: string; swatch: string; label: string }> = {
  red: { text: "text-red-400", swatch: "bg-red-400", label: "Red" },
  orange: { text: "text-orange-400", swatch: "bg-orange-400", label: "Orange" },
  amber: { text: "text-amber-400", swatch: "bg-amber-400", label: "Amber" },
  yellow: { text: "text-yellow-300", swatch: "bg-yellow-300", label: "Yellow" },
  lime: { text: "text-lime-400", swatch: "bg-lime-400", label: "Lime" },
  green: { text: "text-emerald-400", swatch: "bg-emerald-400", label: "Green" },
  teal: { text: "text-teal-400", swatch: "bg-teal-400", label: "Teal" },
  cyan: { text: "text-cyan-400", swatch: "bg-cyan-400", label: "Cyan" },
  sky: { text: "text-sky-400", swatch: "bg-sky-400", label: "Sky" },
  blue: { text: "text-blue-400", swatch: "bg-blue-400", label: "Blue" },
  indigo: { text: "text-indigo-400", swatch: "bg-indigo-400", label: "Indigo" },
  violet: { text: "text-violet-400", swatch: "bg-violet-400", label: "Violet" },
  purple: { text: "text-purple-400", swatch: "bg-purple-400", label: "Purple" },
  fuchsia: { text: "text-fuchsia-400", swatch: "bg-fuchsia-400", label: "Fuchsia" },
  pink: { text: "text-pink-400", swatch: "bg-pink-400", label: "Pink" },
  rose: { text: "text-rose-400", swatch: "bg-rose-400", label: "Rose" },
  brown: { text: "text-amber-700", swatch: "bg-amber-700", label: "Brown" },
  slate: { text: "text-slate-400", swatch: "bg-slate-400", label: "Grey" },
  white: { text: "text-zinc-100", swatch: "bg-zinc-100", label: "White" },
};

/**
 * The icon for a project or task. With a colour but no icon it uses `fallback`
 * in that colour; with neither it shows `fallback` muted, or nothing if
 * `hideWhenUnset` (tasks without an icon just show their status dot).
 */
export function ItemIcon({
  icon,
  color,
  fallback = Layers,
  hideWhenUnset,
  className,
}: {
  icon: string | null;
  color: string | null;
  fallback?: LucideIcon;
  hideWhenUnset?: boolean;
  className?: string;
}) {
  if (!icon && !color && hideWhenUnset) return null;
  const Icon = (icon && ICONS[icon]) || fallback;
  const colorClass = color ? COLORS[color]?.text : undefined;
  return <Icon className={cn("size-3.5 shrink-0", colorClass ?? "text-muted-foreground", className)} />;
}
