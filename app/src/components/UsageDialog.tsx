import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { UsageSection } from "@/components/UsageSettings";

/** Opens the Usage window from anywhere (the sidebar's chart button). */
export const openUsage = () => window.dispatchEvent(new Event("ao:usage"));

/** Settings → Usage on its own, in a window over the app. */
export function UsageDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("ao:usage", show);
    return () => window.removeEventListener("ao:usage", show);
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="border-b px-5 py-3.5">
          <DialogTitle>Usage</DialogTitle>
          <DialogDescription className="sr-only">What Claude Code has used on this Mac: cost, tokens, models, projects and plan limits.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{open && <UsageSection />}</div>
      </DialogContent>
    </Dialog>
  );
}
