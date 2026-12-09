"use client";

import { useState, useTransition } from "react";
import { voteIdeaAction } from "@/app/idea-actions";

/* "I want this": counts at once, and goes back if the server says no. */
export function IdeaVote({ id, votes, voted, mine }: { id: number; votes: number; voted: boolean; mine: boolean }) {
  const [state, setState] = useState({ votes, voted });
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  // Whoever posted it wants it too, so they count for everyone.
  const n = state.votes + 1;

  const toggle = () => {
    const before = state, on = !state.voted;
    setErr("");
    setState({ votes: state.votes + (on ? 1 : -1), voted: on });
    start(async () => {
      const r = await voteIdeaAction(id, on).catch(() => ({ error: "That did not go through. Try again." }));
      if ("error" in r) { setState(before); setErr(r.error); }
      else setState({ votes: r.votes, voted: r.voted });
    });
  };

  return (
    <div className="ib-vote">
      <p className="ib-count" aria-live="polite"><b>{n}</b><span>{n === 1 ? "wants this" : "want this"}</span></p>
      {mine ? <span className="ib-yours">Your idea</span> : (
        <button type="button" className="ib-want" aria-pressed={state.voted} onClick={toggle} disabled={pending}>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill={state.voted ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M12 3.5 14.6 9l5.9.6-4.4 4 1.2 5.9L12 16.6l-5.3 2.9 1.2-5.9-4.4-4L9.4 9z" />
          </svg>
          {state.voted ? "You want this" : "I want this"}
        </button>
      )}
      {err && <p className="ib-err" role="alert">{err}</p>}
    </div>
  );
}
