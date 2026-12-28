// Zooming and moving a picture in the full size viewer. `scale` is screen pixels per picture pixel;
// `x`, `y` how far the picture's middle is from the window's. Kept here, without the DOM, for tests.

export interface View {
  scale: number;
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}

/** The scale that shows all of it, never bigger than its own size. */
export const fitScale = (image: Size, area: Size): number => Math.min(1, area.w / image.w, area.h / image.h);

/** How far in it goes: 8 times its own size, or 8 times what fits for a very large one. */
export const maxScale = (fit: number): number => Math.max(8, fit * 8);

/** Scale and place within bounds: never smaller than fitting, never dragged out of sight. */
export function clampView(v: View, image: Size, area: Size): View {
  const fit = fitScale(image, area);
  const scale = Math.min(maxScale(fit), Math.max(fit, v.scale));
  const room = (size: number, space: number) => Math.max(0, (size * scale - space) / 2);
  const within = (n: number, max: number) => (max ? Math.min(max, Math.max(-max, n)) : 0);
  return { scale, x: within(v.x, room(image.w, area.w)), y: within(v.y, room(image.h, area.h)) };
}

/** Zoomed to `scale`, keeping the spot at `at` (from the window's middle) under the pointer. */
export function zoomTo(v: View, scale: number, at: { x: number; y: number }, image: Size, area: Size): View {
  const fit = fitScale(image, area);
  const next = Math.min(maxScale(fit), Math.max(fit, scale));
  const by = next / v.scale;
  return clampView({ scale: next, x: at.x - (at.x - v.x) * by, y: at.y - (at.y - v.y) * by }, image, area);
}

/** Where a click on a fitting picture zooms to: its own size, or twice as big if it's about that already. */
export const clickScale = (fit: number): number => (fit < 0.8 ? 1 : fit * 2);
