"use client";

import { useState, useTransition } from "react";
import { loadCheckins, saveMyCheckin, type CheckinsView } from "@/app/checkin-actions";
import { usePull } from "@/app/live";
import type { Checkin } from "@/lib/checkins";
import { CHECKIN, weekLabel } from "@/lib/weeks";
import { Face, PersonLink, type Mate } from "./team-ui";

const FIELDS = [
  { key: "done", label: "Done", hint: "What you got done this week" },
  { key: "next", label: "Next", hint: "What you will do next" },
  { key: "stuck", label: "Stuck on", hint: "Anything in your way (the team sees this first)" },
] as const;
type Draft = Record<(typeof FIELDS)[number]["key"], string>;

/* The Check-ins tab: once a week, each teammate says what they did, what is next and what is in their way. The pulse
   on top counts weeks; the people who have not checked in yet this week are shown, without a fuss. */
export function TeamCheckins({ project, me, team, initial }: { project: number; me: number; team: Mate[]; initial: CheckinsView }) {
  const [view, setView] = useState(initial);
  const mine = view.weeks[0]?.entries.find((e) => e.user.id === me);
  const [draft, setDraft] = useState<Draft>({ done: mine?.done ?? "", next: mine?.next ?? "", stuck: mine?.stuck ?? "" });
  const [editing, setEditing] = useState(!mine);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState("");
  const [pending, start] = useTransition();

  usePull(["team"], async (alive) => {
    const r = await loadCheckins(project);
    if (alive() && !("error" in r)) setView(r);
  }, 60_000);

  const save = (d: Draft) => {
    setErr(""); setSaved("");
    start(async () => {
      const r = await saveMyCheckin(project, d).catch(() => ({ error: "That did not go through. Try again." }));
      if ("error" in r) return setErr(r.error);
      setView(r);
      const now = r.weeks[0]?.entries.find((e) => e.user.id === me);
      setDraft({ done: now?.done ?? "", next: now?.next ?? "", stuck: now?.stuck ?? "" });
      setEditing(!now);
      setSaved(now ? "Checked in. Your team can see it." : "Removed.");
    });
  };

  const week = view.weeks[0];
  const inThisWeek = new Set(week?.entries.map((e) => e.user.id));
  const waiting = team.filter((m) => !inThisWeek.has(m.id));
  const { pulse } = view;
  const top = Math.max(1, pulse.team, ...pulse.weeks.map((w) => w.n));

  return (
    <div className="tci">
      <section className="tci-pulse" aria-label="Team pulse">
        <div className="tci-pulse-text">
          <p className="tci-big"><b>{pulse.checkedIn}</b><span>of {pulse.team} checked in this week</span></p>
          <p className="tci-streak">{pulse.streak > 1 ? `${pulse.streak} weeks in a row` : pulse.streak === 1 ? "1 week so far" : "No streak yet"}</p>
        </div>
        <ol className="tci-bars" aria-label={`Check-ins over the last ${pulse.weeks.length} weeks`}>
          {pulse.weeks.map((w) => (
            <li key={w.week} className={w.week === pulse.week ? "is-now" : ""} title={`Week of ${weekLabel(w.week)}: ${w.n} checked in`}>
              <span className="tci-bar" style={{ ["--h" as string]: `${Math.round((w.n / top) * 100)}%` }} />
              <span className="sr-only">Week of {weekLabel(w.week)}: {w.n} checked in.</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="tci-mine" aria-labelledby="tci-mine-h">
        <div className="row between">
          <h2 id="tci-mine-h">Your check-in <span className="muted">· week of {weekLabel(pulse.week)}</span></h2>
          {!editing && mine && <button type="button" className="btn ghost sm" onClick={() => setEditing(true)}>Edit</button>}
        </div>
        {editing ? (
          <form className="tci-form" onSubmit={(e) => { e.preventDefault(); save(draft); }}>
            {FIELDS.map((f) => (
              <label key={f.key} className={`tci-field is-${f.key}`}>
                <span>{f.label}</span>
                <textarea value={draft[f.key]} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} rows={2} maxLength={CHECKIN.max} placeholder={f.hint} />
              </label>
            ))}
            <div className="row">
              <button className="btn" disabled={pending || !(draft.done.trim() || draft.next.trim() || draft.stuck.trim())}>{mine ? "Save" : "Check in"}</button>
              {mine && <button type="button" className="btn ghost" onClick={() => { setDraft({ done: mine.done, next: mine.next, stuck: mine.stuck }); setEditing(false); }}>Cancel</button>}
              {mine && <button type="button" className="linklike small" disabled={pending} onClick={() => save({ done: "", next: "", stuck: "" })}>Remove it</button>}
            </div>
          </form>
        ) : mine && <Entry c={mine} me={me} />}
        {err && <p className="tci-err" role="alert">{err}</p>}
        {saved && <p className="small muted" role="status">{saved}</p>}
      </section>

      {waiting.length > 0 && (
        <p className="tci-waiting">
          <span className="avs">{waiting.slice(0, 6).map((m) => <Face key={m.id} u={m} size={24} />)}</span>
          <span>Not in yet this week: {waiting.map((m) => (m.id === me ? "you" : m.name.split(" ")[0])).join(", ")}</span>
        </p>
      )}

      {view.weeks.map((w) => {
        const others = w.entries.filter((e) => e.user.id !== me || w.week !== pulse.week);
        if (!others.length) return null;
        return (
          <section key={w.week} className="tci-week" aria-label={`Week of ${w.label}`}>
            <h3>{w.week === pulse.week ? "This week" : `Week of ${w.label}`}</h3>
            {others.map((c) => <Entry key={c.id} c={c} me={me} />)}
          </section>
        );
      })}
      {view.weeks.every((w) => !w.entries.length) && <p className="note">Nobody has checked in yet. Three lines once a week keeps everyone in step, even on a busy week.</p>}
    </div>
  );
}

function Entry({ c, me }: { c: Checkin; me: number }) {
  return (
    <article className={`tci-entry${c.stuck ? " is-stuck" : ""}`}>
      <header>
        <PersonLink u={c.user} size={28}><b>{c.user.id === me ? "You" : c.user.name}</b></PersonLink>
        <time className="small muted" dateTime={new Date(c.at * 1000).toISOString()}>{new Date(c.at * 1000).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}{c.edited ? " · edited" : ""}</time>
      </header>
      {c.stuck && <p className="tci-line is-stuck"><span>Stuck on</span>{c.stuck}</p>}
      {c.done && <p className="tci-line"><span>Done</span>{c.done}</p>}
      {c.next && <p className="tci-line"><span>Next</span>{c.next}</p>}
    </article>
  );
}
