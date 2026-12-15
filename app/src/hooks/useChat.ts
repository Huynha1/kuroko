import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { perfLog, since } from "@/lib/perfLog";
import { daemon, errorText } from "@/lib/daemon";
import type { Chat, ChatEntry, DaemonEvent } from "@/types";

/** Output still being written: one content block of the agent's current message. */
export interface LiveBlock {
  index: number;
  type: "text" | "thinking" | "tool_use";
  text: string;
  /** Finished streaming; its stored copy arrives as an entry next. */
  done: boolean;
}

/**
 * A chat's history plus its live output. Opens (or creates) the chat behind a
 * tab, loads what's stored, then follows the daemon's `chat` and `chatStream`
 * events. Entries are kept in order by `seq`; anything missed (a gap, a
 * reconnect) is fetched again.
 */
/** About how much of a chat's history comes in one answer from the daemon. */
const HISTORY_PIECE = 256_000;

export function useChat(taskId: string, tabKey: string) {
  const [chat, setChat] = useState<Chat | null>(null);
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [live, setLive] = useState<LiveBlock[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastSeq = useRef(0);
  /** Opening this chat, for its timings in daemon.log: when the history was asked for, and how long opening took. */
  const opening = useRef<{ t: number; open: number } | null>(null);
  const chatId = chat?.id;

  useEffect(() => {
    let cancelled = false;
    setChat(null);
    setEntries([]);
    setLive([]);
    setLoaded(false);
    lastSeq.current = 0;
    const t = performance.now();
    daemon
      .openChat(taskId, tabKey)
      .then((c) => {
        opening.current = { t: performance.now(), open: since(t) };
        if (!cancelled) setChat(c);
      })
      .catch((err) => !cancelled && setError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [taskId, tabKey]);

  const append = useCallback((more: ChatEntry[]) => {
    const fresh = more.filter((e) => e.seq > lastSeq.current);
    if (!fresh.length) return;
    lastSeq.current = fresh[fresh.length - 1].seq;
    setEntries((prev) => [...prev, ...fresh]);
  }, []);

  /** The chat being shown: a fetch for another (switched away mid-load) is dropped. */
  const current = useRef<string | undefined>(undefined);
  current.current = chatId;

  /**
   * Fetches everything after what we have, in pieces of about HISTORY_PIECE bytes with the
   * window free to draw between them, then adds it all at once. One large answer (a long chat,
   * ~4 MB) froze the window for over a minute while it took it in.
   */
  const catchUp = useCallback(
    async (id: string) => {
      const o = lastSeq.current === 0 ? opening.current : null;
      const got: ChatEntry[] = [];
      let after = lastSeq.current;
      let pieces = 0;
      let slowest = 0;
      let slowestSize = "";
      try {
        for (;;) {
          const t = performance.now();
          const piece = await daemon.chatHistory(id, after, HISTORY_PIECE);
          const took = since(t);
          if (o && took > slowest) slowestSize = `${piece.length} entries, ${JSON.stringify(piece).length} bytes`;
          slowest = Math.max(slowest, took);
          pieces++;
          if (current.current !== id) return;
          if (!piece.length) break;
          got.push(...piece);
          after = piece[piece.length - 1].seq;
          await new Promise((r) => setTimeout(r, 0));
        }
      } catch (err) {
        setError(errorText(err));
        return;
      }
      const t = performance.now();
      append(got);
      setLoaded(true);
      if (o) {
        opening.current = null;
        const fetched = since(o.t);
        // Drawn: the next frames after React has the history.
        requestAnimationFrame(() =>
          setTimeout(() => perfLog(`chat opened: open ${o.open} ms, history ${fetched} ms in ${pieces} pieces (slowest ${slowest} ms for ${slowestSize}; ${got.length} entries), drawn ${since(t)} ms`)),
        );
      }
    },
    [append],
  );

  useEffect(() => {
    if (!chatId) return;
    let fetching: Promise<void> | null = catchUp(chatId).finally(() => (fetching = null));

    const unlisten = listen<DaemonEvent>("daemon-event", ({ payload }) => {
      if (payload.event === "disconnected") {
        setLive([]);
        return;
      }
      if (payload.event === "hello") {
        void catchUp(chatId);
        return;
      }
      if (payload.event === "chat" && payload.chatId === chatId) {
        const e = payload.entry;
        if (e.seq <= lastSeq.current) return;
        if (fetching || e.seq !== lastSeq.current + 1) {
          // Still loading, or we missed something: let the fetch bring it in order.
          if (!fetching) fetching = catchUp(chatId).finally(() => (fetching = null));
          return;
        }
        append([e]);
        // The stored copy of a streamed block replaces its live preview.
        if (e.kind === "sdk" && isType(e.data, "assistant")) setLive((l) => l.filter((b) => !b.done));
        if (e.kind === "sdk" && isType(e.data, "result")) setLive([]);
        return;
      }
      if (payload.event === "chatStream" && payload.chatId === chatId) {
        setLive((l) => applyStream(l, payload.stream as StreamEvent));
      }
    });

    return () => {
      unlisten.then((fn) => fn());
    };
  }, [chatId, append, catchUp]);

  return { chat, entries, live, loaded, error };
}

const isType = (data: unknown, type: string) => (data as { type?: string } | null)?.type === type;

export type StreamEvent =
  | { type: "message_start" }
  | { type: "content_block_start"; index: number; content_block: { type: string } }
  | { type: "content_block_delta"; index: number; delta: { type: string; text?: string; thinking?: string; partial_json?: string } }
  | { type: "content_block_stop"; index: number }
  | { type: "message_delta" | "message_stop" };

export function applyStream(blocks: LiveBlock[], ev: StreamEvent): LiveBlock[] {
  switch (ev.type) {
    case "message_start":
      return [];
    case "content_block_start": {
      const t = ev.content_block.type;
      if (t !== "text" && t !== "thinking" && t !== "tool_use") return blocks;
      return [...blocks.filter((b) => b.index !== ev.index), { index: ev.index, type: t, text: "", done: false }];
    }
    case "content_block_delta": {
      const add = ev.delta.text ?? ev.delta.thinking ?? ev.delta.partial_json ?? "";
      if (!add) return blocks;
      return blocks.map((b) => (b.index === ev.index ? { ...b, text: b.text + add } : b));
    }
    case "content_block_stop":
      return blocks.map((b) => (b.index === ev.index ? { ...b, done: true } : b));
    default:
      return blocks;
  }
}
