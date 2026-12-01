"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { hubData, hubMentions, markAllHubRead, type HubRow, type Mention } from "@/app/hub-actions";
import { usePull } from "@/app/live";
import { AVATAR } from "@/app/bits";
import "./hub.css";

/* The Messages hub (option A, "one list"): every project the person is on and every direct conversation, newest
   first, with All, Projects, Direct and Mentions, and a search over names. On wide screens the open conversation
   sits beside the list; on phones one shows at a time and the conversation has a back button. The list refreshes
   itself when the tab's live stream says something changed. */

type Person = { id: number; name: string; picture: string | null; branch: string };
type Tab = "all" | "projects" | "direct" | "mentions";

const initials = (n: string) => n.split(/\s+/).filter((w) => !w.startsWith("(")).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
export function Avatar({ u, size = 40 }: { u: { id: number; name: string; picture: string | null }; size?: number }) {
  return u.picture
    // eslint-disable-next-line @next/next/no-img-element
    ? <img className="face" src={u.picture} alt="" width={size} height={size} referrerPolicy="no-referrer" />
    : <span className="face" style={{ width: size, height: size, fontSize: size / 2.8, background: AVATAR[Math.abs(u.id) % AVATAR.length] }} aria-hidden="true">{initials(u.name)}</span>;
}
export const ProjectIcon = ({ id, name, size = 40 }: { id: number; name: string; size?: number }) => (
  <span className={`picon c${Math.abs(id) % 8} hub-picon`} style={{ width: size, height: size }} aria-hidden="true">{(name.trim()[0] || "?").toUpperCase()}</span>
);

/* "now", "4 min", "3 h", "Mon", "21 Nov". */
function when(t: number) {
  const s = Date.now() / 1000 - t;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  const d = new Date(t * 1000);
  return s < 6 * 86400 ? d.toLocaleDateString("en-IN", { weekday: "short" }) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
const shown = (r: HubRow) => (r.counts ? r.unread : r.mentions);

export function Hub({ initial, people, children }: { initial: HubRow[]; people: Person[]; children: React.ReactNode }) {
  const path = usePathname(), search = useSearchParams();
  const [rows, setRows] = useState(initial);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [mentions, setMentions] = useState<Mention[] | null>(null);
  const [clearing, setClearing] = useState(false);
  const open = path !== "/messages";
  const picking = !open && search.has("new");

  // Fresh rows whenever a message arrives, someone reads one, or the person joins or leaves a team.
  usePull(["dm", "team", "reads", "teams"], async () => {
    const r = await hubData();
    if (!("error" in r)) setRows(r.rows);
    if (tab === "mentions") { const m = await hubMentions(); if (!("error" in m)) setMentions(m.mentions); }
  }, 60_000);
  useEffect(() => { if (tab === "mentions" && !mentions) void hubMentions().then((m) => { if (!("error" in m)) setMentions(m.mentions); }); }, [tab, mentions]);

  const active = useMemo(() => {
    const p = path.match(/^\/messages\/p\/(\d+)/), d = path.match(/^\/messages\/(\d+)/);
    return p ? `p${p[1]}` : d ? `d${d[1]}` : "";
  }, [path]);
  const needle = q.trim().toLowerCase();
  const list = rows.filter((r) => (tab === "all" || (tab === "projects" ? r.kind === "project" : r.kind === "dm")) && (!needle || r.name.toLowerCase().includes(needle)));
  const known = new Set(rows.filter((r) => r.kind === "dm").map((r) => r.id));
  const strangers = needle.length >= 2 && tab !== "projects" ? people.filter((p) => !known.has(p.id) && p.name.toLowerCase().includes(needle)).slice(0, 8) : [];
  const sum = (f: (r: HubRow) => boolean) => rows.filter(f).reduce((n, r) => n + shown(r), 0);
  const counts: Record<Tab, number> = {
    all: sum(() => true), projects: sum((r) => r.kind === "project"), direct: sum((r) => r.kind === "dm"),
    mentions: rows.reduce((n, r) => n + r.mentions, 0),
  };
  const TABS: [Tab, string][] = [["all", "All"], ["projects", "Projects"], ["direct", "Direct"], ["mentions", "Mentions"]];

  return (
    <div className={`dm hub ${open ? "open" : ""} ${picking ? "picking" : ""}`}>
      <nav className="convos hub-list" aria-label="Conversations">
        <div className="hub-head">
          <h1>Messages</h1>
          <span className="hub-head-actions">
            {counts.all > 0 && (
              <button type="button" className="hub-readall" disabled={clearing} onClick={async () => {
                setClearing(true);
                const r = await markAllHubRead();
                if (!("error" in r)) { setRows(r.rows); setMentions((m) => m?.map((x) => ({ ...x, unread: false })) ?? null); }
                setClearing(false);
              }}>{clearing ? "Marking…" : "Mark all read"}</button>
            )}
            <Link href="/messages?new=1" className="btn sm">New</Link>
          </span>
        </div>
        <label className="hub-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people and projects" aria-label="Search people and projects" />
        </label>
        <div className="hub-tabs" role="group" aria-label="Show">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}{counts[id] > 0 && <span className="mono"> {counts[id] > 99 ? "99+" : counts[id]}</span>}
            </button>
          ))}
        </div>

        {tab === "mentions" ? (
          <div className="hub-rows">
            {mentions === null && <p className="small muted hub-empty">Loading…</p>}
            {mentions?.length === 0 && <p className="small muted hub-empty">When a teammate mentions you with @, it shows here.</p>}
            {mentions?.filter((m) => !needle || m.projectName.toLowerCase().includes(needle) || m.from.toLowerCase().includes(needle)).map((m) => (
              <Link key={m.id} href={`/messages/p/${m.project}?m=${m.id}`} className={`hub-row ${m.unread ? "unread" : ""}`}>
                <ProjectIcon id={m.project} name={m.projectName} />
                <span className="hub-row-body">
                  <span className="hub-row-top"><b className="ellipsis">{m.from} in {m.projectName}</b><time className="mono" suppressHydrationWarning>{when(m.at)}</time></span>
                  <span className="hub-preview">{m.text}</span>
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <div className="hub-rows">
            {list.length === 0 && !strangers.length && (
              <p className="small muted hub-empty">{needle ? "Nobody and no project by that name." : tab === "direct" ? "No conversations yet. Search for someone in your college to start one." : tab === "projects" ? "Join a project and its team chat shows up here." : "No conversations yet. Join a project, or search for someone in your college."}</p>
            )}
            {list.map((r) => {
              const n = shown(r);
              return (
                <Link key={r.key} href={r.href} className={`hub-row ${active === r.key ? "on" : ""} ${n ? "unread" : ""}`} aria-current={active === r.key ? "page" : undefined}>
                  {r.kind === "project" ? <ProjectIcon id={r.id} name={r.name} /> : <Avatar u={r} />}
                  <span className="hub-row-body">
                    <span className="hub-row-top">
                      <b className="ellipsis">{r.name}</b>
                      {r.last && <time className="mono" suppressHydrationWarning>{when(r.last.at)}</time>}
                    </span>
                    <span className="hub-row-bottom">
                      <span className="hub-preview">{r.last ? r.last.text : r.kind === "project" ? "No messages yet. Say hello to your team." : ""}</span>
                      {r.mute !== "all" && (
                        <><svg className="hub-muted" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M13.7 21a2 2 0 0 1-3.4 0M18.6 13A17 17 0 0 1 18 8M6.3 6.3A6 6 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.3-5M2 2l20 20" /></svg><span className="sr-only">muted</span></>
                      )}
                      {n > 0 && <span className="hub-count">{r.mentions && !r.counts ? "@ " : ""}{n > 99 ? "99+" : n}<span className="sr-only"> unread{r.mentions ? `, ${r.mentions} mentioning you` : ""}</span></span>}
                    </span>
                  </span>
                </Link>
              );
            })}
            {strangers.length > 0 && <p className="hub-sub mono">Start a chat</p>}
            {strangers.map((p) => (
              <Link key={`s${p.id}`} href={`/messages/${p.id}`} className="hub-row">
                <Avatar u={p} />
                <span className="hub-row-body"><b className="ellipsis">{p.name}</b><span className="hub-preview">{p.branch || "In your college"}</span></span>
              </Link>
            ))}
          </div>
        )}
      </nav>
      <div className="hub-pane">{children}</div>
    </div>
  );
}
