import http from "node:http";
import https from "node:https";

// Search suggestions for a browser tab's address bar, from Google (what it suggests
// as you type into google.com). Fetched here, not in the app's page, which can't
// call Google directly. Only what's typed in the address bar is sent.

export async function searchSuggestions(q: string): Promise<string[]> {
  const text = q.trim();
  if (!text || text.length > 200) return [];
  try {
    const r = await fetch(`https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(text)}`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!r.ok) return [];
    const body = (await r.json()) as unknown;
    const list = Array.isArray(body) && Array.isArray(body[1]) ? (body[1] as unknown[]) : [];
    return list.filter((s): s is string => typeof s === "string").slice(0, 6);
  } catch {
    return []; // offline or slow: just no suggestions
  }
}

// ── Site icons (favicons) ─────────────────────────────────────────────────────
// For favourites: the icon a site advertises on its own page (the largest of its
// apple-touch-icon / icon links), else its /favicon.ico. Only the site itself is
// asked. Returned as a data: URL so the app can show and keep it.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const MAX_ICON = 256 * 1024;

/**
 * A GET with redirects, through node:http(s) rather than fetch: some sites (YouTube)
 * send more header bytes than fetch allows (16 KB), and fetch then fails outright.
 */
function get(url: string, ms: number, hops = 5): Promise<{ ok: boolean; url: string; type: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "http:" ? http : https;
    const req = lib.get(u, { headers: { "user-agent": UA, accept: "*/*" }, maxHeaderSize: 256 * 1024, timeout: ms }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location && hops > 0) {
        res.resume();
        return void get(new URL(res.headers.location, u).href, ms, hops - 1).then(resolve, reject);
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > 2 * 1024 * 1024) return req.destroy(new Error("too big"));
        chunks.push(c);
      });
      res.on("end", () => resolve({ ok: status >= 200 && status < 300, url: u.href, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

/** Icon links in a page's <head>, best first: apple-touch-icon, then icons by their stated size. */
function iconLinks(html: string, base: string): string[] {
  const head = html.slice(0, 200_000);
  const found: { href: string; rank: number }[] = [];
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    if (!/\bicon\b|apple-touch-icon/.test(rel) || /mask-icon/.test(rel)) continue;
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!href) continue;
    const size = Number(/\bsizes\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? 0);
    const svg = /\.svg(\?|$)/i.test(href) || /image\/svg/i.test(tag);
    const rank = (rel.includes("apple-touch-icon") ? 1000 : 0) + (svg ? 500 : 0) + Math.min(size, 512);
    try {
      found.push({ href: new URL(href.replace(/&amp;/g, "&"), base).href, rank });
    } catch {
      // a broken link
    }
  }
  return found.sort((a, b) => b.rank - a.rank).map((f) => f.href);
}

/** `hrefs`: the icons the page itself names (read in the page, so right even when the site's
 *  home page asks to sign in); tried first. */
export async function siteIcon(pageUrl: string, hrefs: string[] = []): Promise<string | null> {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(page.protocol)) return null;
  const candidates: string[] = hrefs.filter((h) => /^https?:\/\//.test(h));
  try {
    const r = await get(page.origin + "/", 5000);
    if (r.ok && r.type.includes("html")) candidates.push(...iconLinks(r.body.toString("utf8"), r.url));
  } catch {
    // the page didn't load: try the standard place
  }
  // The standard places: the large touch icon, then the small favicon.
  candidates.push(`${page.origin}/apple-touch-icon.png`, `${page.origin}/favicon.ico`);
  for (const href of [...new Set(candidates)].slice(0, 7)) {
    try {
      const r = await get(href, 5000);
      const type = r.type.split(";")[0].trim();
      if (!r.ok || !/^image\//.test(type)) continue;
      const bytes = r.body;
      if (!bytes.length || bytes.length > MAX_ICON) continue;
      return `data:${type};base64,${bytes.toString("base64")}`;
    } catch {
      // next one
    }
  }
  return null;
}
