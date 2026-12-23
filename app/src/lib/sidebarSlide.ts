// Hiding and showing the sidebar. Changing its width a little every frame laid the whole window
// out again each time (chat, terminals, side panel). Instead the layout changes once, and what's
// beside the sidebar slides over with a transform, which the graphics chip does on its own.
//
// What slides is always at its wider size: hiding, it takes the new width first; showing, it
// keeps its old width until the end. So no gap shows at the window's right edge.

import { flushSync } from "react-dom";

const MS = 220;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** The slide under way: ends it at once. */
let finish: (() => void) | null = null;

/** Makes `change` (the sidebar's new width and contents) with a slide. `sidebar` is its panel. */
export function slideSidebar(sidebar: HTMLElement | null, change: () => void) {
  finish?.();
  const beside = sidebar ? [...(sidebar.parentElement?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== sidebar) : [];
  const main = beside.find((el) => el.hasAttribute("data-panel"));
  const inner = main?.firstElementChild as HTMLElement | null | undefined;
  const old = sidebar?.firstElementChild as HTMLElement | null | undefined;
  if (!sidebar || !main || !inner || !old || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return flushSync(change);

  const before = sidebar.getBoundingClientRect();
  const mainWidth = main.getBoundingClientRect().width;
  // A picture of the old contents, fading out over the new ones.
  const ghost = old.cloneNode(true) as HTMLElement;
  const scrolled = [...old.querySelectorAll<HTMLElement>("[data-slot='scroll-area-viewport']")].map((el) => el.scrollTop);
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.removeAttribute("id");
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  ghost.style.cssText += `;position:fixed;left:${before.left}px;top:${before.top}px;width:${before.width}px;height:${before.height}px;max-width:none;overflow:hidden;pointer-events:none;`;

  // Terminals wait for the end before fitting tmux to their new size (TerminalView).
  document.documentElement.classList.add("sidebar-animating");
  flushSync(change);
  const by = before.width - sidebar.getBoundingClientRect().width;

  sidebar.appendChild(ghost);
  ghost.querySelectorAll<HTMLElement>("[data-slot='scroll-area-viewport']").forEach((el, i) => (el.scrollTop = scrolled[i] ?? 0));
  const innerWas = inner.style.cssText;
  // Over the sidebar while it slides, on the window's own background.
  main.style.position = "relative";
  main.style.zIndex = "1";
  main.style.backgroundColor = "var(--sidebar)";
  if (by < 0) {
    inner.style.width = `${mainWidth}px`;
    inner.style.maxWidth = "none";
    inner.style.flexShrink = "0";
    inner.style.flexGrow = "0";
  }

  const how = { duration: MS, easing: EASE };
  const slides = beside.map((el) => el.animate([{ transform: `translateX(${by}px)` }, { transform: "none" }], how));
  const fades = [ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-out", fill: "forwards" })];
  let done = false;
  finish = () => {
    if (done) return;
    done = true;
    finish = null;
    for (const a of [...slides, ...fades]) a.cancel();
    ghost.remove();
    for (const p of ["position", "z-index", "background-color"]) main.style.removeProperty(p);
    inner.style.cssText = innerWas;
    document.documentElement.classList.remove("sidebar-animating");
  };
  const end = finish;
  slides[0].finished.then(end, () => {});
}
