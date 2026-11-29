"use client";

import Link from "next/link";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TeamCard, TeamMsg } from "@/app/team-actions";
import { REACTIONS, REACTION_NAMES } from "@/lib/reactions";
import { FileIcon, ShareFile, VoiceNote, sizeOf } from "@/app/(app)/messages/media";
import { Face, PersonLink, RoleTag } from "./team-ui";

/* One message in the team chat: who sent it, a quoted reply, its words (mentions and links shown, never as HTML),
   its file, a card for a task or page it points to, reactions, and a menu with everything else one can do to it.
   Memoised: typing in the box or a teammate's message arriving does not redraw the rest. */

export type Act = {
  reply: (m: TeamMsg) => void; edit: (m: TeamMsg) => void; remove: (m: TeamMsg) => void; react: (m: TeamMsg, emoji: string, on: boolean) => void;
  pin: (m: TeamMsg, on: boolean) => void; report: (m: TeamMsg) => void; jump: (id: number) => void; view: (m: TeamMsg) => void;
  menu: (id: number | null) => void; reveal: (id: number) => void; loaded: () => void;
};

export const time = (t: number) => new Date(t * 1000).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const GONE = { own: "Message deleted", lead: "Removed by the project lead", admin: "Removed by a college admin" } as const;
const PARTS = /(@\[(?:team|\d{1,9})\]|https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/g;

/* Words with mentions shown as names and web links clickable. Built from text only. */
export function Rich({ text, names }: { text: string; names: Record<number, string> }) {
  return <>{text.split(PARTS).map((p, i) => {
    if (!p) return null;
    const m = p.match(/^@\[(team|\d{1,9})\]$/);
    if (m) return <span key={i} className="mention">@{m[1] === "team" ? "team" : names[Number(m[1])] ?? "someone"}</span>;
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow">{p}</a>;
    return p;
  })}</>;
}

const STATUS_CLASS: Record<string, string> = { "To do": "todo", Doing: "doing", Blocked: "blocked", "In review": "review", Done: "done" };
export function Card({ c }: { c: TeamCard }) {
  const inner = (
    <>
      <span className="msg-card-kind" aria-hidden="true">{c.kind === "task" ? "☑" : "📄"}</span>
      <span className="msg-card-main">
        <b className="ellipsis">{c.title}</b>
        <span className="small"><span className={`msg-card-status ${STATUS_CLASS[c.status] ?? ""}`}>{c.status}</span>{c.sub ? ` · ${c.sub}` : ""}</span>
      </span>
    </>
  );
  const kind = <span className="sr-only">{c.kind === "task" ? "Task: " : "Page: "}</span>;
  return c.gone || !c.href
    ? <div className="msg-card gone">{kind}{inner}</div>
    : <Link className="msg-card" href={c.href}>{kind}{inner}</Link>;
}

function Menu({ m, pinned, canRemove, act }: { m: TeamMsg; pinned: boolean; canRemove: boolean; act: React.MutableRefObject<Act> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [confirm, setConfirm] = useState(false);
  // Placed over the page, not inside the scrolling list, so it is never cut off: above the ⋯ button, or below it
  // when there is no room above, kept on screen. On phones it is a sheet along the bottom instead (CSS).
  const [pos, setPos] = useState<React.CSSProperties | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current, btn = el?.parentElement?.querySelector(".msg-more");
    if (!el || !btn || matchMedia("(max-width: 640px)").matches) return;
    const b = btn.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    const top = b.top - h - 6 >= 8 ? b.top - h - 6 : Math.min(b.bottom + 6, innerHeight - h - 8);
    const left = m.mine ? b.left : b.right - w;
    setPos({ position: "fixed", top: Math.max(8, top), left: Math.max(8, Math.min(left, innerWidth - w - 8)), bottom: "auto", right: "auto" });
  }, [m.mine, confirm]);
  // Scrolling the chat would leave a placed menu behind its message, so a real scroll closes it (a nudge of a few
  // pixels, such as the browser bringing the button into view, does not).
  useEffect(() => {
    const pane = ref.current?.closest(".chat-scroll");
    const start = pane?.scrollTop ?? 0;
    const shut = () => { if (!pane || Math.abs(pane.scrollTop - start) > 24) act.current.menu(null); };
    pane?.addEventListener("scroll", shut, { passive: true });
    window.addEventListener("resize", shut);
    return () => { pane?.removeEventListener("scroll", shut); window.removeEventListener("resize", shut); };
  }, [act]);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const away = (e: PointerEvent) => { if (!ref.current?.parentElement?.contains(e.target as Node)) act.current.menu(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [act]);
  const close = () => act.current.menu(null);
  const mineReacts = new Set(m.reactions.filter((r) => r.mine).map((r) => r.emoji));
  const go = (fn: () => void) => () => { close(); fn(); };
  const editable = m.mine && (m.text || m.file);
  return (
    <div className="msg-menu" role="menu" aria-label="Message actions" ref={ref} style={pos}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.stopPropagation(); close(); (ref.current?.parentElement?.querySelector(".msg-more") as HTMLElement | null)?.focus(); }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
          const i = items.indexOf(document.activeElement as HTMLButtonElement);
          items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
          e.preventDefault();
        }
      }}>
      <div className="msg-emoji" role="group" aria-label="React">
        {REACTIONS.map((e) => (
          <button key={e} type="button" role="menuitemcheckbox" aria-checked={mineReacts.has(e)} title={REACTION_NAMES[e]}
            className={mineReacts.has(e) ? "on" : undefined} onClick={go(() => act.current.react(m, e, !mineReacts.has(e)))}><span aria-hidden="true">{e}</span><span className="sr-only">{REACTION_NAMES[e]}</span></button>
        ))}
      </div>
      {confirm ? (
        <div className="msg-confirm" role="group" aria-label="Confirm">
          <span className="small">{m.mine ? "Delete this message for everyone?" : "Remove this message? The team will see that you removed it."}</span>
          <span className="row nowrap">
            <button type="button" role="menuitem" className="btn danger sm" onClick={go(() => act.current.remove(m))}>{m.mine ? "Delete" : "Remove"}</button>
            <button type="button" role="menuitem" className="btn ghost sm" onClick={() => setConfirm(false)}>Cancel</button>
          </span>
        </div>
      ) : (
        <>
          <button type="button" role="menuitem" onClick={go(() => act.current.reply(m))}>Reply</button>
          {m.text && <button type="button" role="menuitem" onClick={go(() => { void navigator.clipboard?.writeText(m.text.replace(/@\[(team|\d{1,9})\]/g, (_, x: string) => `@${x === "team" ? "team" : m.names[Number(x)] ?? "someone"}`)); })}>Copy text</button>}
          <button type="button" role="menuitem" onClick={go(() => act.current.pin(m, !pinned))}>{pinned ? "Unpin" : "Pin for the team"}</button>
          {editable && <button type="button" role="menuitem" onClick={go(() => act.current.edit(m))}>Edit</button>}
          {(m.mine || canRemove) && <button type="button" role="menuitem" className="neg" onClick={() => setConfirm(true)}>{m.mine ? "Delete" : "Remove (you lead the project)"}</button>}
          {!m.mine && <button type="button" role="menuitem" onClick={go(() => act.current.report(m))}>Report to college admins</button>}
        </>
      )}
    </div>
  );
}

type Props = {
  m: TeamMsg; head: boolean; tail: boolean; pinned: boolean; menuOpen: boolean; flash: boolean; revealed: boolean;
  canRemove: boolean; seen: string; act: React.MutableRefObject<Act>;
};

export const Message = memo(function Message({ m, head, tail, pinned, menuOpen, flash, revealed, canRemove, seen, act }: Props) {
  const who = m.from!;
  const t = <span className="bubble-time">{pinned && <span aria-label="Pinned">📌 </span>}{m.edited && "edited · "}{time(m.created_at)}</span>;
  const quote = m.reply && (
    <button type="button" className="msg-quote" onClick={() => act.current.jump(m.reply!.id)} aria-label={`Replying to ${m.reply.from || "a message"}: ${m.reply.text || "deleted"}. Go to it.`}>
      <b>{m.reply.from || "Message"}</b><span className="ellipsis">{m.reply.gone ? "Message deleted" : m.reply.text}</span>
    </button>
  );
  let body: React.ReactNode;
  if (m.deleted) body = <div className="bubble deleted">{GONE[m.deleted]}{t}</div>;
  else if (m.blocked && !revealed) body = (
    <div className="bubble folded">Message from someone you blocked. <button type="button" className="linklike small" onClick={() => act.current.reveal(m.id)}>Show</button>{t}</div>
  );
  else if (m.file && m.kind === "image") body = (
    <div className="photo-msg">
      {quote}
      <button type="button" className="photo" onClick={() => act.current.view(m)} aria-label={`Open photo from ${who.name}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/files/${m.file.key}`} alt={m.text ? m.text.replace(/@\[(team|\d{1,9})\]/g, "@someone") : `Photo from ${who.name}`} loading="lazy" onLoad={() => act.current.loaded()}
          width={m.file.w ?? undefined} height={m.file.h ?? undefined} style={m.file.w && m.file.h ? { aspectRatio: `${m.file.w} / ${m.file.h}` } : undefined} />
      </button>
      {m.text && <div className="bubble caption"><Rich text={m.text} names={m.names} /></div>}
      {t}
    </div>
  );
  else if (m.file && m.kind === "video") body = (
    <div className="photo-msg">
      {quote}
      <video className="video" src={`/api/files/${m.file.key}`} controls playsInline preload="metadata"
        width={m.file.w ?? undefined} height={m.file.h ?? undefined} style={m.file.w && m.file.h ? { aspectRatio: `${m.file.w} / ${m.file.h}` } : undefined} />
      {m.text && <div className="bubble caption"><Rich text={m.text} names={m.names} /></div>}
      {t}
    </div>
  );
  else if (m.file && m.kind === "voice") body = (
    <div className="file-msg">{quote}<VoiceNote src={`/api/files/${m.file.key}`} seconds={m.file.secs} mine={m.mine} />{t}</div>
  );
  else if (m.file) body = (
    <div className="file-msg">
      {quote}
      <a className="file-card" href={`/api/files/${m.file.key}`} target="_blank" rel="noopener">
        <FileIcon type={m.file.type} />
        <span className="stack" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{m.file.name}</b><span className="small muted">{sizeOf(m.file.size)}</span></span>
      </a>
      <span className="row nowrap file-acts"><a className="small file-dl" href={`/api/files/${m.file.key}?download=1`}>Download</a><ShareFile url={`/api/files/${m.file.key}`} name={m.file.name} type={m.file.type} className="linklike small" /></span>
      {m.text && <div className="bubble caption"><Rich text={m.text} names={m.names} /></div>}
      {t}
    </div>
  );
  else if (!m.text && m.card) body = quote ?? null; // a shared task or page with no words: the card alone, timed below
  else body = (
    <div className={`bubble ${m.mentionsMe ? "mentions-me" : ""}`} title={new Date(m.created_at * 1000).toLocaleString("en-IN")}>
      {quote}
      {m.text ? <Rich text={m.text} names={m.names} /> : null}
      {t}
    </div>
  );
  const cardOnly = !m.deleted && !(m.blocked && !revealed) && !m.text && !m.file && !!m.card;
  const plainBody = !m.deleted && !(m.blocked && !revealed);
  const tools = !m.deleted && (
    <div className="msg-tools">
      <button type="button" className="msg-more" aria-label="More actions for this message" aria-haspopup="menu" aria-expanded={menuOpen}
        onClick={() => act.current.menu(menuOpen ? null : m.id)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      {menuOpen && <Menu m={m} pinned={pinned} canRemove={canRemove} act={act} />}
    </div>
  );
  return (
    <div id={`tm-${m.id}`} className={`msg ${flash ? "tm-flash" : ""}`}>
      {head && !m.mine && (
        <div className="team-who"><PersonLink u={{ id: who.id, name: who.name, picture: who.picture }} /><RoleTag role={who.gone ? "Former member" : who.role} lead={who.lead && !who.gone} /></div>
      )}
      <div className={`bubble-row ${m.mine ? "mine" : ""} ${tail ? "tail" : ""}`}>
        {!m.mine && (tail ? <Link href={`/u/${who.id}`} aria-label={`Open ${who.name}'s profile`}><Face u={who} size={28} /></Link> : <span style={{ width: 28, flex: "none" }} />)}
        {m.mine && tools}
        <div className="msg-body">
          {body}
          {plainBody && m.card && <Card c={m.card} />}
          {cardOnly && <span className="bubble-time card-time">{t.props.children}</span>}
          {plainBody && m.reactions.length > 0 && (
            <div className="msg-reacts">
              {m.reactions.map((r) => (
                <button key={r.emoji} type="button" className={r.mine ? "on" : undefined} aria-pressed={r.mine} title={r.who.join(", ")} onClick={() => act.current.react(m, r.emoji, !r.mine)}>
                  <span aria-hidden="true">{r.emoji}</span> <span>{r.count}</span><span className="sr-only"> {REACTION_NAMES[r.emoji] ?? r.emoji}: {r.who.join(", ")}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {!m.mine && tools}
      </div>
      {seen && <div className="seen">{seen}</div>}
    </div>
  );
});
