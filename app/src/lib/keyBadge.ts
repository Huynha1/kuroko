// The status line's Portkey key badge ("Main · key expires in 29 days"), from Kuroko's own data: the
// gateway in use, when its key was saved here, whether Portkey refuses it, and whether Claude
// Code's key was changed outside Kuroko. A click opens Settings → Gateway at that gateway (and,
// for a key that's expiring or refused, its Replace key dialog).

import { tellWindows } from "@/lib/windowBus";
import { windowTask } from "@/lib/windowKind";
import type { PortkeyBudget, PortkeyGateway } from "@/types";

const DAY = 86_400_000;
const KEY_DAYS = 30;
const WARN_FROM = 25;

export interface KeyBadge {
  text: string;
  tone: "ok" | "warn" | "bad";
  tip: string;
  /** Where a click goes: the gateway's row, and whether to open its Replace key dialog. */
  target: { gateway: string; replace: boolean };
}

export function keyBadge(gateways: PortkeyGateway[], budget: PortkeyBudget | null, now = Date.now()): KeyBadge | null {
  const g = gateways.find((x) => x.active);
  if (!g) return null;
  const at = (replace: boolean) => ({ gateway: g.id, replace });
  if (g.keyChanged)
    return {
      text: `${g.name} · key changed`,
      tone: "warn",
      tip: `Claude Code's key was changed outside Kuroko: it isn't the ${g.name} key saved here.\nClick to use the saved key, or save this one instead.`,
      target: at(false),
    };
  if (budget?.status === "expired")
    return { text: `${g.name} · key refused`, tone: "bad", tip: `Portkey refused the ${g.name} key: it has expired or been revoked.\nClick to replace it.`, target: at(true) };
  if (!g.key)
    return {
      text: `${g.name} · key not saved`,
      tone: "warn",
      tip: `No ${g.name} key is saved in Kuroko yet.\nClick to save the one Claude Code uses, or set one.`,
      target: at(!g.canImport),
    };
  const saved = g.key.savedAt ? Date.parse(g.key.savedAt) : NaN;
  if (!Number.isFinite(saved)) return { text: g.name, tone: "ok", tip: `Claude Code goes through ${g.name}.\nClick for Settings → Gateway.`, target: at(false) };
  const days = Math.floor((now - saved) / DAY);
  const left = KEY_DAYS - days;
  if (left <= 0) return { text: `${g.name} · key expired`, tone: "bad", tip: `The ${g.name} key expired: it was saved ${days} days ago, and Portkey keys last ${KEY_DAYS}.\nClick to replace it.`, target: at(true) };
  const expiring = days >= WARN_FROM;
  return {
    text: `${g.name} · ${keyExpiresText(left).replace(/^K/, "k")}`,
    tone: expiring ? "warn" : "ok",
    tip: `${keyExpiresText(left)} (the ${g.name} key, saved ${days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`}; Portkey keys last ${KEY_DAYS} days).\nThis is the key, not the budget: the budget resets on its own schedule.\nClick ${expiring ? "to replace it" : "for Settings → Gateway"}.`,
    target: at(expiring),
  };
}

/** "Key expires in 20 days", "… tomorrow", "… today". */
export function keyExpiresText(daysLeft: number): string {
  return daysLeft <= 0 ? "Key expired" : daysLeft === 1 ? "Key expires tomorrow" : `Key expires in ${daysLeft} days`;
}

/** Days until a key saved at `savedAt` expires (Portkey keys last 30 days); null if unknown. */
export function keyDaysLeft(savedAt: string | null | undefined, now = Date.now()): number | null {
  const saved = savedAt ? Date.parse(savedAt) : NaN;
  return Number.isFinite(saved) ? KEY_DAYS - Math.floor((now - saved) / DAY) : null;
}

// ── Opening Settings → Gateway at a gateway ────────────────────────────────

let pending: KeyBadge["target"] | null = null;

/** Opens Settings → Claude & chats at the Gateway section, that gateway's row lit (and its key dialog, if asked). */
export function openGateway(target: KeyBadge["target"]) {
  // Settings are in the main window.
  if (windowTask) return void tellWindows({ kind: "open", ask: { what: "gateway", target } });
  pending = target;
  window.dispatchEvent(new CustomEvent("ao:settings", { detail: "claude" }));
  // Settings may be open already: the section hears this too.
  window.dispatchEvent(new CustomEvent("ao:gateway-focus"));
}

/** The gateway Settings was asked to show (once). */
export function takeGatewayFocus(): KeyBadge["target"] | null {
  const t = pending;
  pending = null;
  return t;
}
