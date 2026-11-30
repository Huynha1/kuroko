import { useState } from "react";
import { useFavicon } from "@/lib/favicons";
import { hostOf } from "@/lib/favorites";
import { cn } from "@/lib/utils";

/**
 * A site's logo in a small rounded badge (light, so dark logos like GitHub's show),
 * or its first letter until there is one, or if it has none.
 */
export function SiteIcon({ url, className }: { url: string; className?: string }) {
  const icon = useFavicon(url);
  const [broken, setBroken] = useState<string | null>(null);
  const shown = icon && icon !== broken ? icon : null;
  return (
    <span
      className={cn(
        "flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md text-xs font-semibold uppercase",
        shown ? "bg-zinc-100" : "bg-muted text-foreground/80",
        className,
      )}
    >
      {shown ? (
        <img src={shown} alt="" draggable={false} onError={() => setBroken(shown)} className="size-4 object-contain duration-200 animate-in fade-in-0" />
      ) : (
        hostOf(url).charAt(0)
      )}
    </span>
  );
}
