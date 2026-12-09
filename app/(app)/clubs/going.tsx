"use client";

import { useState, useTransition } from "react";
import { rsvpPlan } from "@/app/plan-actions";
import type { Going } from "@/lib/plans";
import { Av } from "@/app/ui";

type Me = { id: number; name: string; picture: string | null };

/* "Going" on a club plan: answers at once (and goes back if the server says no), with who else is going and a
   calendar file to add it to your own calendar. */
export function PlanGoing({ plan, title, going, me }: { plan: number; title: string; going: Going; me: Me }) {
  const [g, setG] = useState(going);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();

  const toggle = () => {
    const before = g, on = !g.mine;
    setErr("");
    setG({ n: g.n + (on ? 1 : -1), mine: on, faces: on ? [me, ...g.faces].slice(0, 5) : g.faces.filter((f) => f.id !== me.id) });
    start(async () => {
      const r = await rsvpPlan(plan, on).catch(() => ({ error: "That did not go through. Try again." }));
      if ("error" in r) { setG(before); setErr(r.error); }
      else setG((now) => ({ ...now, n: r.going, mine: r.on }));
    });
  };
  const others = g.n - (g.mine ? 1 : 0);

  return (
    <div className="going">
      <button type="button" className="going-btn" aria-pressed={g.mine} onClick={toggle} disabled={pending} aria-label={`${g.mine ? "You are going" : "Say you are going"} to ${title}`}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {g.mine ? <path d="m5 12.5 4.5 4.5L19 7.5" /> : <path d="M12 5v14M5 12h14" />}
        </svg>
        {g.mine ? "Going" : "I'm going"}
      </button>
      {g.n > 0 && (
        <span className="going-who">
          <span className="avs" aria-hidden="true">{g.faces.map((f) => <Av key={f.id} u={f} />)}</span>
          <span className="small">{g.mine ? (others ? `You and ${others} other${others === 1 ? "" : "s"}` : "Just you so far") : `${g.n} going`}</span>
        </span>
      )}
      <a className="going-cal" href={`/api/plans/${plan}/ics`} download>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
        Add to calendar
      </a>
      {err && <p className="going-err" role="alert">{err}</p>}
    </div>
  );
}
