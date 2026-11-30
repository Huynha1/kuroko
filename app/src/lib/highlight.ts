// Syntax colours for code blocks in chats, with Shiki (VS Code's grammars and themes).
// Each language's grammar loads the first time a block in it appears, so the app
// only ever carries the ones in use. The JavaScript regex engine avoids shipping WASM.

import { useEffect, useState } from "react";
import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { bundledLanguages, bundledLanguagesInfo } from "shiki/langs";
import { bundledThemes } from "shiki/themes";

const THEME = "github-dark-default";

let core: Promise<HighlighterCore> | null = null;
const loaded = new Set<string>();
const loading = new Map<string, Promise<void>>();

function highlighter(): Promise<HighlighterCore> {
  core ??= createHighlighterCore({
    themes: [bundledThemes[THEME]()],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  return core;
}
let ready: HighlighterCore | null = null;

/** The grammar's id for what a fence says ("ts", "tsx", "sh", "py"…), or null if Shiki has none. */
export function resolveLang(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const key = raw.toLowerCase().trim();
  if (!(key in bundledLanguages)) return null;
  const info = bundledLanguagesInfo.find((l) => l.id === key || l.aliases?.includes(key));
  return info?.id ?? key;
}

/** The language's proper name for the block's label ("TypeScript", "Shell"…). */
export function languageName(raw: string): string {
  const key = raw.toLowerCase().trim();
  const info = bundledLanguagesInfo.find((l) => l.id === key || l.aliases?.includes(key));
  return info?.name ?? raw;
}

function loadLang(lang: string): Promise<void> {
  if (loaded.has(lang)) return Promise.resolve();
  let p = loading.get(lang);
  if (!p) {
    p = highlighter()
      .then(async (h) => {
        await h.loadLanguage(bundledLanguages[lang as keyof typeof bundledLanguages]);
        ready = h;
        loaded.add(lang);
      })
      .catch(() => {
        // No colours for this one: the block stays plain.
      });
    loading.set(lang, p);
  }
  return p;
}

/**
 * The code as coloured tokens, line by line, once its grammar has loaded (null until
 * then, and for unknown languages). Highlighting itself is synchronous, so a block
 * that's still streaming re-colours as it grows without flickering.
 */
export function useHighlighted(code: string, lang: string | null): ThemedToken[][] | null {
  const [, setTick] = useState(0);
  const has = !!lang && loaded.has(lang);
  useEffect(() => {
    if (lang && !has) void loadLang(lang).then(() => setTick((n) => n + 1));
  }, [lang, has]);
  if (!lang || !has || !ready) return null;
  try {
    return ready.codeToTokens(code, { lang, theme: THEME }).tokens;
  } catch {
    return null;
  }
}
