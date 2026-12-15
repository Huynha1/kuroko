import { daemon } from "@/lib/daemon";
import { since } from "@/lib/perfLog";
import type { ChatEntry } from "@/types";

/** The most of a chat's history one answer carries (bytes of JSON, about). */
export const HISTORY_PIECE = 256_000;

export interface HistoryTimings {
  pieces: number;
  slowest: number;
  slowestSize: string;
}

/**
 * A chat's entries after `afterSeq`, fetched in pieces of about HISTORY_PIECE bytes, with the
 * window free to draw between them. One large answer (a long chat, ~4 MB) froze the whole
 * window for over a minute while it took it in. Returns null if `stillWanted` turns false
 * (switched away mid-load).
 */
export async function fetchHistory(
  chatId: string,
  afterSeq = 0,
  stillWanted: () => boolean = () => true,
  timings?: HistoryTimings,
): Promise<ChatEntry[] | null> {
  const got: ChatEntry[] = [];
  let after = afterSeq;
  for (;;) {
    const t = performance.now();
    const piece = await daemon.chatHistory(chatId, after, HISTORY_PIECE);
    const took = since(t);
    if (timings) {
      timings.pieces++;
      if (took > timings.slowest) {
        timings.slowest = took;
        timings.slowestSize = `${piece.length} entries, ${JSON.stringify(piece).length} bytes`;
      }
    }
    if (!stillWanted()) return null;
    if (!piece.length) return got;
    got.push(...piece);
    after = piece[piece.length - 1].seq;
    await new Promise((r) => setTimeout(r, 0));
  }
}
