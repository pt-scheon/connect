"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { isPublicPage } from "@/lib/routes";
import { jumpSearch } from "@/app/jump-actions";
import type { JumpHit, JumpKind } from "@/lib/jump";

/* The command palette: ⌘K (Ctrl+K) or the search button in the header. Type to jump to a page, a project, a person,
   a club, an idea or an open commission at your college. Results come from app/jump-actions.ts, so it only ever finds
   what the person could find by browsing. The last few places opened are kept on this device, per account. */
const GROUP: Record<JumpKind | "recent", string> = {
  recent: "Recent", action: "Do something", page: "Pages", project: "Projects", person: "People", club: "Clubs", idea: "Ideas", commission: "Commissions",
};
const ORDER: (JumpKind | "recent")[] = ["recent", "action", "project", "person", "club", "idea", "commission", "page"];
const KEEP = 6;
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function Glyph({ kind }: { kind: JumpKind }) {
  const p = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (kind) {
    case "project": return <svg {...p}><path d="M3 7.5 12 3l9 4.5-9 4.5z" /><path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5" /></svg>;
    case "person": return <svg {...p}><circle cx="12" cy="8.5" r="3.6" /><path d="M5 20c1.1-3.3 3.8-5 7-5s5.9 1.7 7 5" /></svg>;
    case "club": return <svg {...p}><circle cx="8" cy="9" r="3" /><circle cx="16.5" cy="9" r="3" /><path d="M2.5 19c.8-2.6 2.9-4 5.5-4s4.7 1.4 5.5 4M13 15.3c1-.2 2.1-.3 3.5-.3 2.6 0 4.7 1.4 5.5 4" /></svg>;
    case "idea": return <svg {...p}><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z" /></svg>;
    case "commission": return <svg {...p}><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 12h18" /></svg>;
    case "action": return <svg {...p}><path d="M12 5v14M5 12h14" /></svg>;
    default: return <svg {...p}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
  }
}

export function Palette({ signedIn, meId }: { signedIn: boolean; meId: number | null }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<JumpHit[]>([]);
  const [recent, setRecent] = useState<JumpHit[]>([]);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const id = useId();
  const store = `connect:jump:${meId ?? 0}`;
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(isMac()), []);

  /* ⌘K or Ctrl+K anywhere, and the header button (it sends "connect:jump"). */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((v) => !v); }
    };
    const ask = () => setOpen(true);
    window.addEventListener("keydown", key);
    window.addEventListener("connect:jump", ask);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("connect:jump", ask); };
  }, []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      try { setRecent((JSON.parse(localStorage.getItem(store) || "[]") as JumpHit[]).filter((h) => h && typeof h.href === "string" && /^\/(?![/\\])/.test(h.href) && typeof h.title === "string").slice(0, KEEP)); } catch { setRecent([]); }
      requestAnimationFrame(() => input.current?.select());
    }
    if (!open && d.open) d.close();
  }, [open, store]);

  /* Results for what is typed, a moment after typing stops. An older answer never replaces a newer one. */
  useEffect(() => {
    if (!open) return;
    const n = ++asked.current;
    setBusy(true);
    const t = setTimeout(() => {
      jumpSearch(q.trim()).then((r) => { if (n === asked.current) { setHits(r); setActive(0); } }).catch(() => {}).finally(() => { if (n === asked.current) setBusy(false); });
    }, q.trim() ? 140 : 0);
    return () => clearTimeout(t);
  }, [q, open]);

  /* What is shown, in groups, and the same rows in one list for the arrow keys (n: a row's place in it). */
  const groups = useMemo(() => {
    const out: { key: string; label: string; rows: { h: JumpHit; n: number }[] }[] = [];
    const seen = new Set<string>();
    let n = 0;
    const add = (key: JumpKind | "recent", rows: JumpHit[]) => {
      const fresh = rows.filter((h) => !seen.has(h.key));
      fresh.forEach((h) => seen.add(h.key));
      if (fresh.length) out.push({ key, label: GROUP[key], rows: fresh.map((h) => ({ h, n: n++ })) });
    };
    if (!q.trim()) add("recent", recent);
    for (const k of ORDER) if (k !== "recent") add(k, hits.filter((h) => h.kind === k));
    return out;
  }, [hits, recent, q]);
  const flat = useMemo(() => groups.flatMap((g) => g.rows.map((r) => r.h)), [groups]);
  const at = Math.min(active, Math.max(flat.length - 1, 0));

  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);

  const go = useCallback((h: JumpHit, newTab = false) => {
    try { localStorage.setItem(store, JSON.stringify([h, ...recent.filter((r) => r.key !== h.key)].slice(0, KEEP))); } catch { /* private browsing */ }
    setOpen(false);
    const path = h.href.split(/[?#]/)[0];
    // Crossing between public and members' pages loads the page afresh, which would hang up a call: a new tab then.
    const crossing = isPublicPage(path) !== isPublicPage(location.pathname);
    if (newTab || (crossing && document.querySelector(".call-screen, .tc, .tc-mini"))) window.open(h.href, "_blank", "noopener");
    else if (crossing || (!signedIn && !isPublicPage(path))) location.assign(h.href);
    else router.push(h.href);
  }, [recent, router, signedIn, store]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) { e.preventDefault(); setActive((at + 1) % Math.max(flat.length, 1)); }
    else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) { e.preventDefault(); setActive((at - 1 + flat.length) % Math.max(flat.length, 1)); }
    else if (e.key === "Home" && flat.length) { e.preventDefault(); setActive(0); }
    else if (e.key === "End" && flat.length) { e.preventDefault(); setActive(flat.length - 1); }
    else if (e.key === "Enter" && flat[at]) { e.preventDefault(); go(flat[at], e.metaKey || e.ctrlKey); }
  };
  const forget = () => { try { localStorage.removeItem(store); } catch { /* nothing kept */ } setRecent([]); input.current?.focus(); };

  return (
    <>
      <button type="button" className="sh-top-icon sh-top-search" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K"
        aria-label="Search Connect" title={`Search (${mac ? "⌘" : "Ctrl+"}K)`}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
      </button>
      <dialog ref={dialog} className="sh-k" aria-label="Search Connect" onClose={() => setOpen(false)}
        onMouseDown={(e) => { if (e.target === dialog.current) setOpen(false); }}>
        <div className="sh-k-box">
          <div className="sh-k-field">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
            <input ref={input} type="text" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} maxLength={60} spellCheck={false} autoComplete="off"
              placeholder={signedIn ? "Jump to a project, person, club or idea" : "Jump to a page"}
              role="combobox" aria-expanded={flat.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
              aria-activedescendant={flat[at] ? `${id}-${at}` : undefined} aria-label="Search Connect" aria-busy={busy} />
            <button type="button" className="sh-k-esc" onClick={() => setOpen(false)} aria-label="Close">esc</button>
          </div>
          <div ref={list} id={`${id}-list`} className="sh-k-list" role="listbox" aria-label="Results">
            {groups.map((g) => (
              <div key={g.key} role="group" aria-labelledby={`${id}-g-${g.key}`} className="sh-k-group">
                <p id={`${id}-g-${g.key}`} className="sh-k-cap" role="presentation">{g.label}</p>
                {g.rows.map(({ h, n }) => (
                  <div key={`${g.key}:${h.key}`} id={`${id}-${n}`} data-i={n} role="option" aria-selected={n === at} className="sh-k-row"
                    onMouseMove={() => n !== at && setActive(n)} onClick={(e) => go(h, e.metaKey || e.ctrlKey)}>
                    <span className={`sh-k-ico is-${h.kind}`}><Glyph kind={h.kind} /></span>
                    <span className="sh-k-text"><b>{h.title}</b>{h.sub && <small>{h.sub}</small>}</span>
                    <span className="sh-k-go" aria-hidden="true">↵</span>
                  </div>
                ))}
              </div>
            ))}
            {!flat.length && !busy && (
              <p className="sh-k-none">{q.trim() ? <>Nothing matches “{q.trim()}”. Try a project, a name or a skill.</> : "Start typing to search."}</p>
            )}
          </div>
          <div className="sh-k-foot">
            <p className="sh-k-keys" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>{mac ? "⌘" : "Ctrl"}</kbd><kbd>↵</kbd> new tab</span></p>
            {!q.trim() && recent.length > 0 && <button type="button" className="sh-k-clear" onClick={forget}>Clear recent</button>}
          </div>
        </div>
      </dialog>
    </>
  );
}
