import type { SVGProps } from "react";
import { siObsidian } from "simple-icons";
import { cn } from "@/lib/utils";

/**
 * Obsidian's logo, for what links to it (Settings → Obsidian, the side panel's Obsidian tab).
 * Always in Obsidian's purple: their brand rules ask that it isn't recolored
 * (https://obsidian.md/brand), so it doesn't take the grey other icons do.
 */
export function ObsidianIcon({ className, style, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("shrink-0", className)} style={{ ...style, fill: `#${siObsidian.hex}`, stroke: "none" }} {...props}>
      <path d={siObsidian.path} />
    </svg>
  );
}
