// Settings and lists kept in this Mac's app storage are read once and held in memory. With a task
// in its own window there are two copies: when one window saves, the other reads it again, so
// neither shows (or saves back) an old one.

export function onSavedElsewhere(keys: string[], reload: () => void) {
  if (typeof window === "undefined") return;
  // Only fired in the windows that didn't make the change.
  window.addEventListener("storage", (e) => {
    if (e.key === null || keys.includes(e.key)) reload();
  });
}
