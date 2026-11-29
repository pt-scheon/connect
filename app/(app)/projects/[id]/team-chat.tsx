"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  deleteTeamMessage, editTeamMessage, loadOlderTeamChat, loadTeamChat, pinTeamMessage, reactTeamMessage, reportTeamMessage,
  searchTeamChat, sendTeamMessage, teamCards, teamTyping, type Pin, type SearchHit, type TeamMsg,
} from "@/app/team-actions";
import { prepare } from "@/app/(app)/messages/chat";
import { DOCS, FileIcon, OK_EXT, UPLOAD, VoiceRecorder, docType, kindOf, sizeOf } from "@/app/(app)/messages/media";
import { useLive, usePull } from "@/app/live";
import { Face, RoleTag, type Mate } from "./team-ui";
import { Message, Rich, time, type Act } from "./team-message";
import { MentionBox, fromTokens, labelsFor, toTokens, type Picks } from "./mention-box";
import "./team-chat.css";

export { RoleTag } from "./team-ui";

/* The team's group chat (one per project, the same one in the team space and the Messages hub).
   - New messages, edits, deletions, reactions and how far each teammate has read arrive when the tab's live stream
     says the chat changed (app/live.tsx), and every 30 seconds besides; a tab that fell behind keeps asking until it
     has caught up, so nothing is skipped.
   - A message you send shows at once as "Sending…". If it fails it says so, with Retry: the retry carries the same
     id, so a message that did arrive is never sent twice.
   - What you were writing is kept per project in this browser until you send it. */

type Pending = { id: string; cid: string; file: File; url: string | null; progress: number; error?: string };
type Out = { cid: string; text: string; shown: string; reply: TeamMsg | null; state: "sending" | "failed"; error?: string };
type Reads = { id: number; last: number }[];

const AT_ONCE = 6;
const newCid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^a-z0-9]/gi, "").slice(0, 32);
const calm = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
function day(t: number) {
  const d = new Date(t * 1000), today = new Date(), y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}
/* Adds messages that are not on screen yet, keeping the list in id order. */
function merge(list: TeamMsg[], more: TeamMsg[]): TeamMsg[] {
  const have = new Set(list.map((m) => m.id));
  const fresh = more.filter((m) => !have.has(m.id));
  if (!fresh.length) return list;
  return [...list, ...fresh].sort((a, b) => a.id - b.id);
}
/* Drafts live in this browser only (never sent anywhere), one per person per project. */
type Draft = { text: string; picks: [string, number | "team"][] };
const readDraft = (k: string): Draft | null => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } };
const writeDraft = (k: string, d: Draft | null) => { try { if (d && d.text.trim()) localStorage.setItem(k, JSON.stringify(d)); else localStorage.removeItem(k); } catch { /* storage is off */ } };

/* Uploads one attachment with progress: photo, video, document or voice note. */
function upload(project: number, p: { file: File; w?: number; h?: number; voice?: boolean; seconds?: number }, o: { caption: string; reply?: number; cid: string },
  onProgress: (n: number) => void): Promise<{ message?: TeamMsg; error?: string }> {
  return new Promise((resolve) => {
    const fd = new FormData();
    fd.append("project", String(project)); fd.append("file", p.file); fd.append("caption", o.caption); fd.append("cid", o.cid);
    if (o.reply) fd.append("reply", String(o.reply));
    if (p.w) fd.append("w", String(p.w)); if (p.h) fd.append("h", String(p.h));
    if (p.voice) fd.append("voice", "1"); if (p.seconds) fd.append("seconds", String(p.seconds));
    const x = new XMLHttpRequest();
    x.open("POST", "/api/team/attach");
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { try { resolve(JSON.parse(x.responseText)); } catch { resolve({ error: "Upload failed." }); } };
    x.onerror = () => resolve({ error: "Upload failed. Check your connection." });
    x.send(fd);
  });
}

/* Reporting a message: what is wrong, and what the admins will and will not see. */
function ReportDialog({ m, onCancel, onSend }: { m: TeamMsg; onCancel: () => void; onSend: (kind: string, note: string) => Promise<string | null> }) {
  const [kind, setKind] = useState("abuse");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLInputElement>("input")?.focus(); }, []);
  return (
    <div className="modal-back" onClick={onCancel}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="report-title" ref={ref} onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Tab") {
            // Keep focus inside the dialog while it is open.
            const f = [...(ref.current?.querySelectorAll<HTMLElement>("input,textarea,button") ?? [])];
            const i = f.indexOf(document.activeElement as HTMLElement);
            if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1]?.focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0]?.focus(); }
          }
        }}>
        <h2 id="report-title">Report this message</h2>
        <blockquote className="report-quote small"><b>{m.from?.name}</b>{" "}{m.text ? <Rich text={m.text} names={m.names} /> : m.file?.name}</blockquote>
        <p className="small muted">Your college&apos;s admins will see this one message, who sent it and that you reported it. Nothing else from this chat. The sender is not told who reported it.</p>
        <fieldset className="stack tight">
          <legend className="small">What is wrong?</legend>
          {[["abuse", "Abusive or harassing"], ["spam", "Spam or fake"], ["other", "Something else"]].map(([v, l]) => (
            <label key={v} className="report-opt small"><input type="radio" name="report-kind" value={v} checked={kind === v} onChange={() => setKind(v)} /> {l}</label>
          ))}
        </fieldset>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Anything the admins should know (optional)" aria-label="Note for the admins" />
        {err && <span className="small neg" role="alert">{err}</span>}
        <div className="row">
          <button type="button" className="btn danger sm" disabled={busy} onClick={async () => { setBusy(true); const why = await onSend(kind, note); setBusy(false); if (why) setErr(why); }}>Send report</button>
          <button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/* `roster`: the row of the team's names and roles (the hub shows the team in its own header instead).
   `focus`: a message to scroll to once the chat opens, such as a mention picked in the hub.
   `readBefore`: how far this person had read before opening it; a "New messages" line goes after it.
   `blocked`: people this person blocked; their messages are folded away and their typing is not shown. */
export function TeamChat({ project, me, lead = false, team, initial, initialOlder = false, initialPins, initialRev = -1, initialReads = [], readBefore = 0, blocked = [],
  roster = true, focus = 0, anon = false }: {
  project: number; me: number; lead?: boolean; team: Mate[]; initial: TeamMsg[]; initialOlder?: boolean; initialPins: Pin[]; initialRev?: number;
  initialReads?: Reads; readBefore?: number; blocked?: number[]; roster?: boolean; focus?: number; anon?: boolean;
}) {
  const [msgs, setMsgs] = useState<TeamMsg[]>(initial);
  const [older, setOlder] = useState(initialOlder);
  // Set when the server stops treating this person as on the team: they left or were removed while the chat was open.
  const [gone, setGone] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pinned, setPinned] = useState<Pin[]>(initialPins);
  const [showPins, setShowPins] = useState(false);
  const [reads, setReads] = useState<Reads>(initialReads);
  const [flash, setFlash] = useState(0);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const [text, setText] = useState("");
  const [reply, setReply] = useState<TeamMsg | null>(null);
  const [editing, setEditing] = useState<TeamMsg | null>(null);
  const [outbox, setOutbox] = useState<Out[]>([]);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<Pending[]>([]);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [view, setView] = useState<TeamMsg | null>(null);
  const [typing, setTyping] = useState<Record<number, { name: string; until: number }>>({});
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [away, setAway] = useState(false);
  const [fresh, setFresh] = useState(0);
  const [reporting, setReporting] = useState<TeamMsg | null>(null);
  const picks = useRef<Picks>(new Map());
  const picker = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null), docs = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null), scroller = useRef<HTMLDivElement>(null);
  const lastRef = useRef(0);
  lastRef.current = msgs.length ? msgs[msgs.length - 1].id : 0;
  const revRef = useRef(initialRev);
  // Whether the view is at the newest message: new ones scroll into view only then, so reading history is not interrupted.
  const atEnd = useRef(true), awayRef = useRef(false);
  // When earlier messages are added on top, the scroll position is moved by their height so the view stays put.
  const keep = useRef<number | null>(null);
  const draftBeforeEdit = useRef<Draft | null>(null);
  const lastPing = useRef(0);
  const pinnedIds = useMemo(() => new Set(pinned.map((p) => p.id)), [pinned]);
  const others = useMemo(() => team.filter((u) => u.id !== me), [team, me]);
  const labels = useMemo(() => labelsFor(others), [others]);
  const dk = `connect:draft:${me}:${project}`;
  const blockedKey = blocked.join(",");

  // What you were writing here last time.
  useEffect(() => {
    const d = readDraft(dk);
    if (d?.text) { setText(d.text); picks.current = new Map(d.picks ?? []); }
  }, [dk]);
  useEffect(() => {
    if (editing) return;
    const t = setTimeout(() => writeDraft(dk, { text, picks: [...picks.current.entries()] }), 300);
    return () => clearTimeout(t);
  }, [text, editing, dk]);

  /* Messages that arrived (from the server, or the answer to one's own send). */
  const arrived = (list: TeamMsg[]) => {
    setMsgs((m) => merge(m, list));
    const cids = new Set(list.map((x) => x.cid).filter(Boolean));
    if (cids.size) setOutbox((o) => o.filter((x) => !cids.has(x.cid)));
    const senders = new Set(list.map((x) => x.from?.id).filter(Boolean));
    if (senders.size) setTyping((t) => (Object.keys(t).some((k) => senders.has(Number(k))) ? Object.fromEntries(Object.entries(t).filter(([k]) => !senders.has(Number(k)))) : t));
    if (!atEnd.current) { const n = list.filter((x) => !x.mine && x.kind !== "system").length; if (n) setFresh((f) => f + n); }
  };
  /* Messages already on screen that were edited, deleted or reacted to. */
  const changed = (list: TeamMsg[]) => {
    const by = new Map(list.map((x) => [x.id, x]));
    setMsgs((m) => (m.some((x) => by.has(x.id)) ? m.map((x) => by.get(x.id) ?? x) : m));
  };

  usePull(["team", "edits", "reads"], async (alive) => {
    for (let i = 0; i < 50; i++) {
      const r = await loadTeamChat(project, lastRef.current, revRef.current);
      if (!alive()) return;
      if ("error" in r) { setGone(true); return; }
      setPinned(r.pins);
      setReads(r.reads);
      if (r.messages.length) { lastRef.current = r.messages[r.messages.length - 1].id; arrived(r.messages); }
      if (r.changed.length) changed(r.changed);
      revRef.current = r.rev;
      if (!r.more && !r.changesMore) break;
    }
  });
  // Cards for tasks and pages follow their task: when the board changes, ask for the current state of those shown.
  usePull(["tasks"], async () => {
    const refs = msgs.filter((m) => m.card).map((m) => ({ kind: m.card!.kind, id: m.card!.id }));
    if (!refs.length) return;
    const r = await teamCards(project, refs);
    if ("error" in r) return;
    setMsgs((list) => list.map((m) => {
      const c = m.card && r.cards[`${m.card.kind}:${m.card.id}`];
      return c && JSON.stringify(c) !== JSON.stringify(m.card) ? { ...m, card: c } : m;
    }));
  }, 60_000);

  // "Someone is typing", from the live stream: shown for a few seconds after their last keystroke.
  useLive("typing", (d) => {
    const e = d as { project?: number; user: number; name: string };
    if (e.project !== project || e.user === me || blockedKey.split(",").includes(String(e.user))) return;
    setTyping((t) => ({ ...t, [e.user]: { name: e.name, until: Date.now() + 6000 } }));
  });
  useEffect(() => {
    const t = setInterval(() => setTyping((x) => {
      const now = Date.now(), live = Object.entries(x).filter(([, v]) => v.until > now);
      return live.length === Object.keys(x).length ? x : Object.fromEntries(live);
    }), 1000);
    return () => clearInterval(t);
  }, []);

  // Opened at a message (a mention in the hub, or an alert): go to it once.
  useEffect(() => { if (focus) void jump(focus); }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = scroller.current;
    if (keep.current != null && el) { el.scrollTop += el.scrollHeight - keep.current; keep.current = null; return; }
    if (atEnd.current) end.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, outbox.length]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !el.offsetParent) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight + 2, 140) + "px";
  }, [text, files.length, recording, reply, editing]);

  /* Earlier history, a page at a time. Returns the messages it added. */
  const loadEarlier = async (): Promise<TeamMsg[]> => {
    if (loadingOlder || !msgs.length) return [];
    setLoadingOlder(true);
    try {
      const r = await loadOlderTeamChat(project, msgs[0].id);
      if ("error" in r) { setErr(r.error); return []; }
      keep.current = scroller.current?.scrollHeight ?? null;
      setOlder(r.older);
      setMsgs((m) => merge(m, r.messages));
      return r.messages;
    } catch { setErr("Could not load earlier messages. Check your connection."); return []; }
    finally { setLoadingOlder(false); }
  };
  const jump = async (id: number) => {
    setShowPins(false); setSearching(false); setMenuFor(null);
    // A message further back is fetched page by page until it is on screen.
    let first = msgs[0]?.id ?? 0, more = older;
    for (let i = 0; i < 40 && !document.getElementById(`tm-${id}`) && first > id && more; i++) {
      try {
        const r = await loadOlderTeamChat(project, first);
        if ("error" in r || !r.messages.length) break;
        first = r.messages[0].id; more = r.older;
        setOlder(r.older);
        setMsgs((m) => merge(m, r.messages));
      } catch { break; }
      await new Promise((ok) => requestAnimationFrame(() => ok(null)));
    }
    const el = document.getElementById(`tm-${id}`);
    if (!el) { setErr("That message could not be found. It may have been deleted."); return; }
    atEnd.current = false;
    el.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" });
    setFlash(id); setTimeout(() => setFlash(0), 1800);
  };
  const toLatest = () => { atEnd.current = true; setFresh(0); end.current?.scrollIntoView({ block: "end", behavior: calm() ? "auto" : "smooth" }); };

  /* ---------- sending ---------- */
  const post = (o: Out) => {
    setOutbox((x) => [...x.filter((y) => y.cid !== o.cid), { ...o, state: "sending", error: undefined }]);
    atEnd.current = true;
    void (async () => {
      try {
        const r = await sendTeamMessage(project, o.text, { replyTo: o.reply?.id, cid: o.cid });
        if ("error" in r) { setOutbox((x) => x.map((y) => (y.cid === o.cid ? { ...y, state: "failed", error: r.error } : y))); return; }
        arrived([r.message]);
      } catch {
        setOutbox((x) => x.map((y) => (y.cid === o.cid ? { ...y, state: "failed", error: "Not sent. Check your connection." } : y)));
      }
    })();
  };
  const clearBox = () => { setText(""); setReply(null); picks.current = new Map(); writeDraft(dk, null); };
  const send = () => {
    if (files.length) { if (!uploading) void sendFiles(); return; }
    const shown = text.trim();
    if (!shown) return;
    if (editing) { void saveEdit(); return; }
    setErr("");
    post({ cid: newCid(), text: toTokens(shown, picks.current), shown, reply, state: "sending" });
    clearBox();
    box.current?.focus();
  };
  const startEdit = (m: TeamMsg) => {
    if (!editing) draftBeforeEdit.current = { text, picks: [...picks.current.entries()] };
    const f = fromTokens(m.text, labels, m.names);
    picks.current = f.picks;
    setEditing(m); setReply(null); setText(f.text); setErr("");
    requestAnimationFrame(() => { box.current?.focus(); const l = box.current?.value.length ?? 0; box.current?.setSelectionRange(l, l); });
  };
  const stopEdit = () => {
    const d = draftBeforeEdit.current;
    setEditing(null); setText(d?.text ?? ""); picks.current = new Map(d?.picks ?? []);
    draftBeforeEdit.current = null;
  };
  const saveEdit = async () => {
    const m = editing;
    if (!m) return;
    // The box is free again at once; the edit shows when the server has it.
    const shown = text.trim(), saved = new Map(picks.current), draft = draftBeforeEdit.current;
    stopEdit();
    try {
      const r = await editTeamMessage(project, m.id, toTokens(shown, saved));
      if (!("error" in r)) { changed([r.message]); return; }
      setErr(r.error);
    } catch { setErr("Your edit was not saved. Check your connection and try again."); }
    // Not saved: back into the edit, with the words kept.
    draftBeforeEdit.current = draft; picks.current = saved; setEditing(m); setText(shown);
  };

  const addFiles = (list: FileList | File[]) => {
    setErr(""); setAttachOpen(false);
    const incoming = [...list], room = AT_ONCE - files.length;
    if (incoming.length > room) setErr(`Up to ${AT_ONCE} files at a time.`);
    const next: Pending[] = [];
    for (const f of incoming.slice(0, Math.max(0, room))) {
      const k = kindOf(f);
      if (!OK_EXT.test(f.name) && !/^(image\/(jpeg|png|webp|gif)|video\/(mp4|quicktime|webm))$/.test(f.type)) { setErr(`${f.name}: send photos, videos, PDFs, Word, PowerPoint, Excel or text files.`); continue; }
      // Photos are shrunk before upload, so a big one from a phone camera is fine at this point.
      if (f.size > (k === "image" ? UPLOAD.image * 3 : UPLOAD[k])) { setErr(`${f.name} is ${sizeOf(f.size)}. The limit for ${k === "image" ? "photos" : k === "video" ? "videos" : "files"} is ${sizeOf(UPLOAD[k])}.`); continue; }
      next.push({ id: newCid(), cid: newCid(), file: f, url: k !== "file" ? URL.createObjectURL(f) : null, progress: 0 });
    }
    if (next.length) setFiles((x) => [...x, ...next]);
  };
  const drop = (id: string) => setFiles((x) => { const g = x.find((p) => p.id === id); if (g?.url) URL.revokeObjectURL(g.url); return x.filter((p) => p.id !== id); });
  const sendFiles = async () => {
    setUploading(true); setErr("");
    let caption = toTokens(text.trim(), picks.current);
    const rep = reply;
    for (const p of files) {
      const ready = await prepare(p.file);
      if (ready.file.size > UPLOAD[kindOf(ready.file)]) { setErr(`${p.file.name} is too big even after shrinking.`); setFiles((x) => x.map((y) => (y.id === p.id ? { ...y, error: "Too big" } : y))); continue; }
      const r = await upload(project, ready, { caption, reply: rep?.id, cid: p.cid }, (n) => setFiles((x) => x.map((y) => (y.id === p.id ? { ...y, progress: n } : y))));
      if (r.error || !r.message) { setErr(r.error ?? "Upload failed."); setFiles((x) => x.map((y) => (y.id === p.id ? { ...y, error: r.error } : y))); break; }
      caption = ""; clearBox();
      atEnd.current = true; arrived([r.message]); drop(p.id);
    }
    setUploading(false);
    box.current?.focus();
  };
  const sendVoice = async (file: File, seconds: number) => {
    setRecording(false); setUploading(true); setErr("");
    const r = await upload(project, { file, voice: true, seconds }, { caption: "", reply: reply?.id, cid: newCid() }, () => {});
    setUploading(false);
    if (r.error || !r.message) { setErr(r.error ?? "Could not send the voice note."); return; }
    setReply(null); atEnd.current = true; arrived([r.message]);
  };
  const onType = (v: string) => {
    setText(v);
    // Tell the team you are typing, at most every few seconds.
    if (v.trim() && !editing && Date.now() - lastPing.current > 3000) { lastPing.current = Date.now(); void teamTyping(project).catch(() => {}); }
  };

  // Search, a moment after typing stops.
  useEffect(() => {
    if (!searching) return;
    const q = query.trim();
    if (q.length < 2) { setHits(null); return; }
    const t = setTimeout(async () => {
      try { const r = await searchTeamChat(project, q); if ("error" in r) setErr(r.error); else setHits(r.hits); } catch { /* offline: the list stays as it was */ }
    }, 250);
    return () => clearTimeout(t);
  }, [query, searching, project]);

  /* What each message's menu does. One object for every message, so they need not be redrawn when it changes. */
  const act = useRef<Act>(null!);
  act.current = {
    reply: (m) => { if (editing) stopEdit(); setReply(m); requestAnimationFrame(() => box.current?.focus()); },
    edit: startEdit,
    remove: async (m) => {
      try { const r = await deleteTeamMessage(project, m.id); if ("error" in r) setErr(r.error); else { changed([r.message]); if (editing?.id === m.id) stopEdit(); } }
      catch { setErr("Could not delete it. Check your connection."); }
    },
    react: async (m, emoji, on) => {
      try { const r = await reactTeamMessage(project, m.id, emoji, on); if ("error" in r) setErr(r.error); else changed([r.message]); }
      catch { setErr("Could not react. Check your connection."); }
    },
    pin: async (m, on) => {
      try {
        const r = await pinTeamMessage(project, m.id, on);
        if ("error" in r) { setErr(r.error); return; }
        setPinned(r.pins);
      } catch { setErr("Could not pin it. Check your connection."); }
    },
    report: (m) => setReporting(m),
    jump: (id) => void jump(id),
    view: (m) => setView(m),
    menu: (id) => setMenuFor(id),
    reveal: (id) => setRevealed((s) => new Set(s).add(id)),
    loaded: () => { if (atEnd.current) end.current?.scrollIntoView({ block: "end" }); },
  };

  // "New messages" goes before the first message from someone else that arrived since this person last read.
  const firstUnread = useMemo(() => msgs.find((m) => m.id > readBefore && !m.mine && m.kind !== "system" && !m.deleted)?.id ?? 0, [msgs, readBefore]);
  // "Seen by" under one's own newest message: teammates whose read position has reached it.
  const lastMine = useMemo(() => [...msgs].reverse().find((m) => m.mine && !m.deleted)?.id ?? 0, [msgs]);
  const seenText = useMemo(() => {
    if (!lastMine || lastMine !== msgs.at(-1)?.id && msgs.slice(msgs.findIndex((m) => m.id === lastMine) + 1).some((m) => !m.mine && m.kind !== "system")) return "";
    const by = others.filter((u) => reads.some((r) => r.id === u.id && r.last >= lastMine));
    if (!others.length) return "";
    if (by.length === others.length) return others.length === 1 ? `Seen by ${by[0].name.split(" ")[0]}` : "Seen by everyone";
    return by.length ? `Seen by ${by.map((u) => u.name.split(" ")[0]).join(", ")}` : "Sent";
  }, [lastMine, msgs, others, reads]);

  // The list only changes with the messages, pins, menus and reads, not with every key typed in the box: with a long
  // history loaded, rebuilding it on each keystroke would make typing lag.
  const list = useMemo(() => {
    let prevDay = "";
    const out: React.ReactNode[] = [];
    msgs.forEach((m, i) => {
      const d = day(m.created_at), showDay = d !== prevDay;
      prevDay = d;
      if (showDay) out.push(<div key={`day-${m.id}`} className="chat-day"><span>{d}</span></div>);
      if (m.id === firstUnread) out.push(<div key="unread" className="chat-unread" role="separator" aria-label="New messages"><span>New messages</span></div>);
      if (m.kind === "system") { out.push(<div key={m.id} id={`tm-${m.id}`} className="team-system"><span>{m.text}</span></div>); return; }
      const prev = msgs[i - 1], next = msgs[i + 1];
      const sameAs = (o?: TeamMsg) => !!o && o.kind !== "system" && o.from?.id === m.from?.id && day(o.created_at) === d && Math.abs(o.created_at - m.created_at) < 300;
      const head = !sameAs(prev) || showDay || m.id === firstUnread, tail = !sameAs(next) || next?.id === firstUnread;
      out.push(<Message key={m.id} m={m} head={head} tail={tail} pinned={pinnedIds.has(m.id)} menuOpen={menuFor === m.id} flash={flash === m.id}
        revealed={revealed.has(m.id)} canRemove={lead && !m.mine} seen={m.id === lastMine ? seenText : ""} act={act} />);
    });
    return out;
  }, [msgs, pinnedIds, menuFor, flash, revealed, lead, firstUnread, lastMine, seenText]);

  const searchButton = (
    <button type="button" className="tchat-search-btn" onClick={() => setSearching(true)} aria-label="Search this chat" title="Search this chat">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
    </button>
  );
  const typers = Object.values(typing).map((t) => t.name.replace(/ \(fake\)$/, "").split(" ")[0]);
  const replyText = (m: TeamMsg) => (m.text ? m.text.replace(/@\[(team|\d{1,9})\]/g, (_, x: string) => `@${x === "team" ? "team" : m.names[Number(x)] ?? "someone"}`) : m.file ? m.file.name : "");

  return (
    <section className={`chat team-chat ${dragging ? "dragging" : ""}`} aria-label="Team chat"
      onDragOver={(e) => { if (!gone && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (!gone && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}>
      {dragging && <div className="drop-hint">Drop to attach</div>}
      {(roster || searching) && <div className="tchat-top">
        {searching ? (
          <div className="tchat-search" role="search">
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this chat" aria-label="Search this chat" autoFocus maxLength={100}
              onKeyDown={(e) => { if (e.key === "Escape") { setSearching(false); setQuery(""); setHits(null); } }} />
            <button type="button" className="btn ghost sm" onClick={() => { setSearching(false); setQuery(""); setHits(null); }}>Close</button>
          </div>
        ) : (
          <>
            {roster ? (
              <div className="team-roster" aria-label="The team">
                {team.map((u) => (
                  <Link key={u.id} href={`/u/${u.id}`} className="roster-chip" title={`Open ${u.name}'s profile`}>
                    <Face u={u} size={22} /><span className="ellipsis">{u.name.split(" ")[0]}</span><RoleTag role={u.role} lead={u.lead} />
                  </Link>
                ))}
              </div>
            ) : null}
            {searchButton}
          </>
        )}
      </div>}
      {searching && query.trim().length >= 2 && (
        <div className="tchat-hits" aria-live="polite">
          {hits === null ? <span className="small muted">Searching…</span>
            : hits.length === 0 ? <span className="small muted">Nothing matches “{query.trim()}”.</span>
            : <ul aria-label="Matching messages">{hits.map((h) => (
                <li key={h.id}><button type="button" onClick={() => void jump(h.id)}>
                  <span className="row between nowrap"><b className="ellipsis">{h.from}</b><span className="small muted">{day(h.at)}, {time(h.at)}</span></span>
                  <span className="small ellipsis">{h.text}</span>
                </button></li>
              ))}</ul>}
        </div>
      )}
      {pinned.length > 0 && (
        <div className="pin-bar">
          <button type="button" className="pin-top" onClick={() => setShowPins(!showPins)} aria-expanded={showPins}>
            <span aria-hidden="true">📌</span>
            <span className="ellipsis"><b>{pinned[0].from}:</b> {pinned[0].text}</span>
            <span className="small muted pin-count">{pinned.length === 1 ? "1 pinned" : `${pinned.length} pinned`}</span>
          </button>
          {showPins && (
            <ul className="pin-list">
              {pinned.map((p) => (
                <li key={p.id}>
                  <button type="button" className="pin-go" onClick={() => void jump(p.id)}>
                    <span className="ellipsis"><b>{p.from}</b> {p.text}</span>
                    <span className="small muted">Pinned by {p.by.split(" ")[0]}</span>
                  </button>
                  <button type="button" className="linkbtn small" onClick={() => void act.current.pin({ id: p.id } as TeamMsg, false)}>Unpin</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="tchat-pane">
        {/* In the hub the team is in the header above, so search floats over the messages instead of taking a row. */}
        {!roster && !searching && <span className="tchat-float">{searchButton}</span>}
        <div className="chat-scroll" aria-live="polite" aria-relevant="additions" ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget, gap = el.scrollHeight - el.scrollTop - el.clientHeight;
            atEnd.current = gap < 80;
            if (atEnd.current && fresh) setFresh(0);
            const a = gap > 320;
            if (a !== awayRef.current) { awayRef.current = a; setAway(a); }
          }}>
          {older && msgs.length > 0 && (
            <button type="button" className="btn sm ghost tc-older" onClick={() => void loadEarlier()} disabled={loadingOlder}>
              {loadingOlder ? "Loading…" : "Load earlier messages"}
            </button>
          )}
          {msgs.length === 0 && outbox.length === 0 && (
            <div className="chat-empty">
              <b>Say hello to your team</b>
              <span className="small muted">Only the people on this project can read this chat. Plan the next milestone, share screenshots, ask for help. Type @ to mention someone. Pin what everyone needs to see.</span>
            </div>
          )}
          {list}
          {outbox.map((o) => (
            <div key={o.cid} className="msg pending">
              <div className="bubble-row mine tail">
                <div className="msg-body">
                  <div className={`bubble ${o.state}`}>
                    {o.reply && <span className="msg-quote"><b>{o.reply.from?.name ?? "Message"}</b><span className="ellipsis">{replyText(o.reply)}</span></span>}
                    {o.shown}
                    <span className="bubble-time">{o.state === "sending" ? "Sending…" : "Not sent"}</span>
                  </div>
                  {o.state === "failed" && (
                    <span className="out-acts small" role="alert">
                      {o.error} <button type="button" className="linklike small" onClick={() => post(o)}>Retry</button>
                      {" · "}<button type="button" className="linklike small" onClick={() => setOutbox((x) => x.filter((y) => y.cid !== o.cid))}>Discard</button>
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
          {typers.length > 0 && <div className="chat-typing" aria-hidden="true">{typers.length === 1 ? `${typers[0]} is typing…` : typers.length === 2 ? `${typers[0]} and ${typers[1]} are typing…` : "Several people are typing…"}</div>}
          <div ref={end} />
        </div>
        {away && (
          <button type="button" className="tchat-latest" onClick={toLatest} aria-label={fresh ? `Jump to the latest message, ${fresh} new` : "Jump to the latest message"}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7" /></svg>
            {fresh > 0 && <b>{fresh > 99 ? "99+" : fresh}</b>}
          </button>
        )}
      </div>

      {gone ? (
        <div className="chat-input team-gone" role="alert">
          <b>You are no longer on this team.</b> <span className="small muted">Its chat is closed to you now.</span>
        </div>
      ) : (
        <form className={`chat-input ${recording ? "is-rec" : ""}`} onSubmit={(e) => { e.preventDefault(); send(); }}>
          {(reply || editing) && (
            <div className="compose-bar">
              <span className="ellipsis small">
                <b>{editing ? "Editing your message" : `Replying to ${reply!.from?.name ?? "a message"}`}</b>
                {!editing && reply && <span className="muted">: {replyText(reply)}</span>}
              </span>
              <button type="button" className="tray-x" onClick={() => (editing ? stopEdit() : setReply(null))} aria-label={editing ? "Cancel editing" : "Cancel reply"}>×</button>
            </div>
          )}
          {files.length > 0 && (
            <div className="tray" aria-label="Attachments to send">
              {files.map((p) => (
                <div key={p.id} className={`tray-item ${p.error ? "bad" : ""}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {p.url && kindOf(p.file) === "video" ? <video src={p.url} muted playsInline /> : p.url ? <img src={p.url} alt="" />
                    : <span className="tray-file"><FileIcon type={docType(p.file.name)} /><span className="ellipsis small">{p.file.name}</span></span>}
                  {uploading && !p.error ? <span className="tray-bar"><b style={{ width: `${Math.round(p.progress * 100)}%` }} /></span>
                    : <button type="button" className="tray-x" onClick={() => drop(p.id)} aria-label={`Remove ${p.file.name}`}>×</button>}
                </div>
              ))}
            </div>
          )}
          {attachOpen && (
            <div className="attach-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setAttachOpen(false); camera.current?.click(); }}><i className="am cam">📷</i>Camera</button>
              <button type="button" role="menuitem" onClick={() => { setAttachOpen(false); picker.current?.click(); }}><i className="am gal">🖼️</i>Photos &amp; videos</button>
              <button type="button" role="menuitem" onClick={() => { setAttachOpen(false); docs.current?.click(); }}><i className="am doc">📄</i>Document</button>
              <span className="small muted am-note">Photos {sizeOf(UPLOAD.image)} · videos {sizeOf(UPLOAD.video)} · files {sizeOf(UPLOAD.file)}</span>
            </div>
          )}
          {recording && <VoiceRecorder anon={anon} onDone={sendVoice} onCancel={(why) => { setRecording(false); if (why) setErr(why); }} />}
          <button type="button" className={`attach ${attachOpen ? "on" : ""}`} onClick={() => setAttachOpen(!attachOpen)} disabled={uploading || files.length >= AT_ONCE || recording || !!editing}
            aria-label="Attach" aria-expanded={attachOpen} title="Camera, photos, videos or documents">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
          </button>
          <input ref={picker} type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <input ref={camera} type="file" accept="image/*,video/*" capture="environment" hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <input ref={docs} type="file" accept={DOCS} multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <MentionBox ref={box} value={text} onChange={onType} team={others} picks={picks} label="Message the team"
            placeholder={editing ? "Edit your message" : files.length ? "Add a caption (optional)" : "Message the team"}
            onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length && !editing) { e.preventDefault(); addFiles(f); } }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); return; }
              if (e.key === "Escape") { if (editing) stopEdit(); else if (reply) setReply(null); return; }
              // Up in an empty box edits your newest message, as in most chat apps.
              if (e.key === "ArrowUp" && !text && !editing) {
                const m = [...msgs].reverse().find((x) => x.mine && !x.deleted && x.kind === "text");
                if (m) { e.preventDefault(); startEdit(m); }
              }
            }} />
          {!recording && !text.trim() && !files.length && !editing ? (
            <button type="button" className="send mic" disabled={uploading} aria-label="Record a voice note" title="Record a voice note" onClick={() => { setAttachOpen(false); setErr(""); setRecording(true); }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" /></svg>
            </button>
          ) : !recording && (
            <button className="send" disabled={(!text.trim() && !files.length) || uploading} aria-label={editing ? "Save the edit" : "Send"}>
              {editing ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 2 11 13" /><path d="M22 2 15 22l-4-9-9-4 20-7z" /></svg>}
            </button>
          )}
          {err && <span className="chat-err" role="alert">{err} <button type="button" className="linklike small" onClick={() => setErr("")}>Dismiss</button></span>}
          {note && <span className="chat-note small" role="status">{note}</span>}
        </form>
      )}

      {view?.file && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Photo" onClick={() => setView(null)}
          onKeyDown={(e) => e.key === "Escape" && setView(null)} tabIndex={-1} ref={(el) => el?.focus()}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/files/${view.file.key}`} alt={view.text ? replyText(view) : "Photo"} onClick={(e) => e.stopPropagation()} />
          <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <span className="small">{view.from?.name}{view.text ? `: ${replyText(view)}` : ""}</span>
            <button type="button" className="btn sm ghost" onClick={() => { void act.current.pin(view, !pinnedIds.has(view.id)); setView(null); }}>{pinnedIds.has(view.id) ? "Unpin" : "Pin"}</button>
            <a className="btn sm ghost" href={`/api/files/${view.file.key}?download=1`}>Download</a>
            <button type="button" className="btn sm" onClick={() => setView(null)}>Close</button>
          </div>
        </div>
      )}
      {reporting && (
        <ReportDialog m={reporting} onCancel={() => setReporting(null)} onSend={async (kind, words) => {
          try {
            const r = await reportTeamMessage(project, reporting.id, kind, words);
            if ("error" in r) return r.error;
            setReporting(null); setNote("Reported. Your college's admins will look at it."); setTimeout(() => setNote(""), 6000);
            return null;
          } catch { return "Could not send the report. Check your connection."; }
        }} />
      )}
    </section>
  );
}
