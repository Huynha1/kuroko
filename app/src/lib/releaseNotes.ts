// The changelog, built into the app, so each version carries its own notes (no network).
import changelog from "../../../CHANGELOG.md?raw";

export interface Release {
  /** Without the "v", as the app reports its version. */
  version: string;
  date: string | null;
  /** The release's notes, as Markdown (its ### sections). */
  notes: string;
}

/** Every released version in CHANGELOG.md, newest first (Unreleased left out). */
export const RELEASES: Release[] = changelog
  .split(/^## /m)
  .slice(1)
  .map((section): Release | null => {
    const [head, ...rest] = section.split("\n");
    const m = head.match(/^v(\d+\.\d+\.\d+\S*)(?:\s+\(([^)]+)\))?/);
    return m ? { version: m[1], date: m[2] ?? null, notes: rest.join("\n").trim() } : null;
  })
  .filter((r): r is Release => !!r && !!r.notes);

export const RELEASES_URL = "https://github.com/Huynha1/kuroko/releases";

export { headlines } from "@/lib/headlines";

/** A version's own page of notes on GitHub. */
export const releaseUrl = (version: string) => `${RELEASES_URL}/tag/v${version}`;
