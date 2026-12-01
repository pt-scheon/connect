"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { incomingTeamCalls, type IncomingTeamCall } from "@/app/team-actions";
import { usePull } from "@/app/live";
import { tone } from "./tones";
import { closeSystemNote, systemNote } from "./system-note";

/* A teammate started a team call: a popup on every page with Join and Dismiss, ringing for up to 30 seconds. It
   comes from the tab's live stream (the digest's "calls" number changes) and goes away by itself once the person
   joins on another device or the call ends. Not shown on that project's own team space, which has its own Join bar.
   While the tab is in the background it also shows a system notification, if the person allowed them. */
const RING_FOR = 30_000;
const SEEN = "connect.teamcalls.seen";

const seenIds = (): Set<number> => {
  try { return new Set(JSON.parse(sessionStorage.getItem(SEEN) ?? "[]")); } catch { return new Set(); }
};
const remember = (ids: Set<number>) => {
  try { sessionStorage.setItem(SEEN, JSON.stringify([...ids].slice(-50))); } catch { /* private mode: only this page remembers */ }
};

export function TeamCallAlert() {
  const [calls, setCalls] = useState<IncomingTeamCall[]>([]);
  const [canAsk, setCanAsk] = useState(false);
  const seen = useRef<Set<number> | null>(null);
  const stop = useRef<() => void>(() => {});
  const ringTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const path = usePathname();
  const router = useRouter();

  const quiet = () => { stop.current(); stop.current = () => {}; clearTimeout(ringTimer.current); };

  usePull(["calls", "teams"], async (alive) => {
    const r = await incomingTeamCalls();
    if (!alive() || "error" in r) return;
    seen.current ??= seenIds();
    const fresh = r.calls.filter((c) => !seen.current!.has(c.id));
    for (const c of fresh) seen.current.add(c.id);
    remember(seen.current);
    setCalls((shown) => {
      // Keep only popups whose call is still waiting for this person, then add the new ones.
      const open = new Set(r.calls.map((c) => c.id));
      for (const c of shown) if (!open.has(c.id)) closeSystemNote(`teamcall-${c.id}`);
      return [...shown.filter((c) => open.has(c.id)), ...fresh];
    });
    if (fresh.length) {
      const c = fresh[0];
      quiet();
      stop.current = tone("ring");
      // Browsers block vibrating before the first tap on the page, and log an error for it.
      if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.([400, 200, 400]);
      ringTimer.current = setTimeout(quiet, RING_FOR);
      const who = c.from?.name ?? "A teammate";
      systemNote(`${who} started a ${c.video ? "video" : "voice"} call`, `${c.projectName} team call on Connect. Tap to join.`, `teamcall-${c.id}`, `/projects/${c.project}/chat?join=1`);
    }
  }, 15_000);

  // Nothing left to show: stop ringing.
  useEffect(() => { if (!calls.length) quiet(); }, [calls.length]);
  useEffect(() => () => quiet(), []);
  useEffect(() => { setCanAsk(typeof Notification !== "undefined" && Notification.permission === "default"); }, [calls.length]);

  const visible = calls.filter((c) => !path.startsWith(`/projects/${c.project}/`));
  const top = visible[0];
  // How long ago the call started, kept fresh while the popup is up.
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!top) return;
    setNow(Math.floor(Date.now() / 1000));
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15_000);
    return () => clearInterval(t);
  }, [top]);
  // Esc dismisses the popup on top, unless the person is typing somewhere.
  useEffect(() => {
    if (!top) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) && !el.closest(".tc-alert")) return;
      quiet(); closeSystemNote(`teamcall-${top.id}`); setCalls((xs) => xs.filter((x) => x.id !== top.id));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [top]);

  if (!top) return null;
  const c = top;
  const dismiss = () => { quiet(); closeSystemNote(`teamcall-${c.id}`); setCalls((xs) => xs.filter((x) => x.id !== c.id)); };
  const join = () => { quiet(); closeSystemNote(`teamcall-${c.id}`); setCalls((xs) => xs.filter((x) => x.id !== c.id)); router.push(`/projects/${c.project}/chat?join=1`); };
  const who = c.from?.name ?? "A teammate";
  const mins = Math.floor(Math.max(0, now - c.since) / 60);
  const ago = mins < 1 ? "Just now" : `${mins} min ago`;

  return (
    <div className="tc-alert" role="alertdialog" aria-live="assertive" aria-label={`${who} started a team call in ${c.projectName}`}>
      <span className="tc-alert-face call-pulse on" aria-hidden="true">
        {c.from?.picture ? <img src={c.from.picture} alt="" width={48} height={48} /> : <b>{who[0]?.toUpperCase()}</b>}
      </span>
      <span className="tc-alert-text">
        <b className="ellipsis">{who}</b>
        <span className="ellipsis">{c.video ? "Video" : "Voice"} call · {c.projectName}{visible.length > 1 ? ` · ${visible.length - 1} more` : ""}</span>
        <span className="tc-alert-when"><span className="sr-only">Started </span>{ago}</span>
        {canAsk && (
          <button type="button" className="tc-alert-ask" onClick={() => void Notification.requestPermission().then((p) => setCanAsk(p === "default"))}>
            Alert me when Connect is in the background
          </button>
        )}
      </span>
      <span className="tc-alert-actions">
        <button type="button" className="tc-alert-no" onClick={dismiss} aria-label="Dismiss" title="Dismiss (Esc)">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <button type="button" className="tc-alert-yes" onClick={join}>Join</button>
      </span>
    </div>
  );
}
