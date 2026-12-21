import { useState } from "react";
import { Ticket } from "lucide-react";
import { useFavicon } from "@/lib/favicons";
import { useJiraStatus } from "@/lib/jira";
import { cn } from "@/lib/utils";

/** Jira's blue: the outline of the Ticket tab's icon. */
const JIRA_BLUE = "#2684FF";
/**
 * The logo filled dark with a thin blue edge (a blue drop shadow each way around a black
 * shape): the Ticket tab's icon, so it isn't mistaken for a browser tab showing Jira.
 */
const OUTLINE = `brightness(0) ${["0.75px 0", "-0.75px 0", "0 0.75px", "0 -0.75px"].map((d) => `drop-shadow(${d} 0 ${JIRA_BLUE})`).join(" ")}`;

/**
 * Jira's logo, as your Jira site shows it (its icon, fetched like a browser tab's), where the
 * app means Jira. Before Jira is connected (no site to ask), or if the site has none: a ticket.
 * `outline`: dark with a blue edge (the Ticket tab).
 */
export function JiraIcon({ className, outline = false }: { className?: string; outline?: boolean }) {
  const site = useJiraStatus()?.site ?? "";
  const icon = useFavicon(site);
  const [broken, setBroken] = useState<string | null>(null);
  if (!site || !icon || icon === broken) return <Ticket className={cn(outline && "text-[#2684FF]", className)} />;
  return (
    <img
      src={icon}
      alt=""
      draggable={false}
      onError={() => setBroken(icon)}
      style={outline ? { filter: OUTLINE } : undefined}
      className={cn("shrink-0 object-contain", className)}
    />
  );
}

/** The Ticket side tab's icon: Jira's logo, dark with a blue outline. */
export function TicketIcon({ className }: { className?: string }) {
  return <JiraIcon className={className} outline />;
}
