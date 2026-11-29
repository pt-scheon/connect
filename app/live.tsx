"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* The tab's one live connection (app/api/live). Kept outside React, so the header, the hub, a chat, the board and the
   call screens all share it, and it survives moving between pages of one layout.
   - It reconnects on its own (the server asks for a retry after 2 seconds) and, after three failures in a row,
     falls back to asking every 3 seconds, trying the stream again every minute.
   - Each "digest" lists numbers that change when anything the person can see changes. Screens compare them with
     what they show and fetch what is new by cursor, so a tab that was asleep or offline catches up.
   - "call" and "team" carry call signalling; "typing" carries who is typing. */

export type Digest = {
  dm: number; team: number; edits: number; tasks: number; inbox: number; reads: number; teams: string; calls: string;
  unread: { messages: number; inbox: number };
};
type Handler = (data: unknown) => void;
type State = { device: string; started: boolean; es: EventSource | null; fails: number; poll: ReturnType<typeof setInterval> | null; retry: ReturnType<typeof setTimeout> | null;
  handlers: Map<string, Set<Handler>>; digest: Digest | null; mode: "stream" | "poll" | "off" };

const g = globalThis as unknown as { __connectLive?: State };
const live = (): State => (g.__connectLive ??= {
  device: (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^a-z0-9-]/gi, "").slice(0, 36),
  started: false, es: null, fails: 0, poll: null, retry: null, handlers: new Map(), digest: null, mode: "off",
});

function emit(type: string, data: unknown) {
  const s = live();
  if (type === "digest") s.digest = data as Digest;
  for (const fn of [...(s.handlers.get(type) ?? [])]) { try { fn(data); } catch (e) { console.error(e); } }
}
function startPolling() {
  const s = live();
  if (s.poll) return;
  s.mode = "poll"; emit("mode", "poll");
  const ask = async () => {
    try {
      const r = await fetch(`/api/live?poll=1&device=${s.device}`, { cache: "no-store" });
      if (!r.ok) return;
      const j = await r.json() as { digest: Digest; events: { event: string; data: unknown }[] };
      emit("digest", j.digest);
      for (const e of j.events) emit(e.event, e.data);
    } catch { /* offline: try again next time */ }
  };
  void ask();
  s.poll = setInterval(ask, 3000);
  // Try the stream again in a minute.
  s.retry = setTimeout(() => { stopPolling(); s.fails = 0; connect(); }, 60_000);
}
function stopPolling() {
  const s = live();
  if (s.poll) clearInterval(s.poll);
  if (s.retry) clearTimeout(s.retry);
  s.poll = null; s.retry = null;
}
function connect() {
  const s = live();
  if (typeof EventSource === "undefined") return startPolling();
  s.es?.close();
  const es = new EventSource(`/api/live?device=${s.device}`);
  s.es = es;
  es.addEventListener("digest", (e) => { s.fails = 0; if (s.mode !== "stream") { s.mode = "stream"; emit("mode", "stream"); } emit("digest", JSON.parse((e as MessageEvent).data)); });
  for (const type of ["call", "team", "typing"]) es.addEventListener(type, (e) => emit(type, JSON.parse((e as MessageEvent).data)));
  es.onerror = () => {
    // The browser reconnects by itself; after three failures without a digest in between, poll instead.
    if (++s.fails >= 3) { es.close(); s.es = null; startPolling(); }
  };
}

/* Starts the tab's stream once. The members' layouts render <LiveStart /> for verified members only. */
export function LiveStart() {
  useEffect(() => {
    const s = live();
    if (s.started) return;
    s.started = true;
    connect();
    // Back online: open the stream again now rather than waiting for the browser's retry or the minute's poll.
    window.addEventListener("online", () => {
      if (s.mode === "poll" || !s.es || s.es.readyState === 2) { stopPolling(); s.fails = 0; connect(); }
    });
  }, []);
  return null;
}

/* This tab's id: the same one the server knows the stream by, so call signalling reaches it. */
export const liveDevice = () => live().device;
export const liveDigest = () => live().digest;

/* Calls `fn` for each event of this type while the component is mounted. */
export function onLive(type: string, fn: Handler): () => void {
  const s = live();
  const set = s.handlers.get(type) ?? s.handlers.set(type, new Set()).get(type)!;
  set.add(fn);
  return () => { set.delete(fn); };
}
export function useLive(type: string, fn: (data: unknown) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onLive(type, (d) => ref.current(d)), [type]);
}

/* Calls `fn` whenever one of the named digest numbers changes (and once a stream (re)connects with a change), so a
   screen fetches what is new. */
export function useDigest(keys: (keyof Digest)[], fn: (d: Digest, prev: Digest | null) => void) {
  const ref = useRef(fn), prev = useRef<Digest | null>(live().digest);
  ref.current = fn;
  const k = keys.join(",");
  useEffect(() => onLive("digest", (data) => {
    const d = data as Digest, p = prev.current;
    prev.current = d;
    if (!p || k.split(",").some((x) => JSON.stringify(d[x as keyof Digest]) !== JSON.stringify(p[x as keyof Digest]))) ref.current(d, p);
  }), [k]);
}

/* The unread counts for the header, the bottom bar and the tab title, kept live. */
/* Keeps a screen up to date. Runs `pull` when one of the named digest numbers changes, when the tab is shown again
   or comes back online, and every `every` ms while it is on screen. One pull runs at a time; a change that arrives
   during a pull runs one more after it. A pull that throws (offline, the server restarting) is tried again after 2,
   4, 8… up to 30 seconds, so a change the stream announced is never dropped. `alive()` turns false once the screen
   is gone, for pulls that loop over pages. Returns a function that pulls now. */
export function usePull(keys: (keyof Digest)[], pull: (alive: () => boolean) => Promise<void>, every = 30_000): () => void {
  const fn = useRef(pull);
  fn.current = pull;
  const go = useRef<() => void>(() => {});
  useEffect(() => {
    let alive = true, busy = false, again = false, wait = 2000;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const isAlive = () => alive;
    const run = async () => {
      if (!alive) return;
      if (busy) { again = true; return; }
      busy = true;
      if (retry) { clearTimeout(retry); retry = null; }
      try {
        do { again = false; await fn.current(isAlive); } while (again && alive);
        wait = 2000;
      } catch {
        if (alive) retry = setTimeout(() => void run(), wait);
        wait = Math.min(wait * 2, 30_000);
      } finally { busy = false; }
    };
    go.current = () => void run();
    const t = setInterval(() => { if (!document.hidden) void run(); }, every);
    const wake = () => { if (!document.hidden) void run(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      alive = false; clearInterval(t); if (retry) clearTimeout(retry);
      document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake);
    };
  }, [every]);
  useDigest(keys, () => go.current());
  return useCallback(() => go.current(), []);
}

export function useUnread(initial: { messages: number; inbox: number }) {
  const [u, setU] = useState(initial);
  useEffect(() => { setU(initial); }, [initial.messages, initial.inbox]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive("digest", (d) => setU((d as Digest).unread));
  return u;
}
