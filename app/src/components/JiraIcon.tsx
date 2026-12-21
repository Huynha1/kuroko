import { useState } from "react";
import { Ticket } from "lucide-react";
import { useFavicon } from "@/lib/favicons";
import { useJiraStatus } from "@/lib/jira";
import { cn } from "@/lib/utils";

/**
 * Jira's logo, as your Jira site shows it (its icon, fetched like a browser tab's), where the
 * app means Jira. Before Jira is connected (no site to ask), or if the site has none: a ticket.
 */
export function JiraIcon({ className }: { className?: string }) {
  const site = useJiraStatus()?.site ?? "";
  const icon = useFavicon(site);
  const [broken, setBroken] = useState<string | null>(null);
  if (!site || !icon || icon === broken) return <Ticket className={className} />;
  return <img src={icon} alt="" draggable={false} onError={() => setBroken(icon)} className={cn("shrink-0 object-contain", className)} />;
}
