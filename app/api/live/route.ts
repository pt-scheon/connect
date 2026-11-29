import { currentUser } from "@/lib/auth";
import { isMember } from "@/lib/college";
import { all, get, run, now } from "@/lib/db";
import { drop, ping, sweep } from "@/lib/calls";
import { inCall, sweepCall, touchCall } from "@/lib/teamspace";
import { digestFor, subscribe, type Digest, type LiveEvent } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/* The one live stream a browser tab keeps open (app/live.tsx), as Server-Sent Events:
   - "digest": numbers that change whenever something the person can see changes (lib/realtime.ts). The tab
     compares them with what it shows and fetches what is new, by cursor, through the usual checks.
   - "call": rings, answers and connection details for direct calls (what /api/calls/events used to send).
   - "team": connection details for a team call this tab is in (what /api/team-call/events used to send), and why
     it ended: the call ended, another tab took over, or the person is no longer on the team.
   - "typing": someone typing in a chat this person can see.
   With ?poll=1 it answers once, as JSON: the fallback for networks that break long streams. */
const DEVICE = /^[a-z0-9-]{8,40}$/i;

type Out = { event: string; data: unknown };

/* Call signals waiting for this tab. Signals for all of a person's tabs (a ring, a hang-up) stay a couple of minutes
   so every tab sees them; each tab remembers which it passed on. Signals for one tab are deleted once sent. */
function callSignals(userId: number, device: string, seen: Set<number>): Out[] {
  const out: Out[] = [];
  for (const r of all("SELECT * FROM call_signals WHERE to_id=? AND (to_device IS NULL OR to_device=?) ORDER BY id", userId, device)) {
    if (seen.has(r.id)) continue;
    out.push({ event: "call", data: { type: r.type, call: r.call_id, payload: JSON.parse(r.payload ?? "null") } });
    if (r.to_device) run("DELETE FROM call_signals WHERE id=?", r.id); else seen.add(r.id);
  }
  return out;
}
function teamSignals(userId: number, device: string): Out[] {
  const out: Out[] = [];
  for (const r of all("SELECT * FROM team_signals WHERE to_id=? AND to_device=? ORDER BY id", userId, device)) {
    out.push({ event: "team", data: { type: r.type, call: r.call_id, from: { user: r.from_id, device: r.from_device }, payload: JSON.parse(r.payload ?? "null") } });
    run("DELETE FROM team_signals WHERE id=?", r.id);
  }
  return out;
}
/* The team call this tab is in, if any, and whether it is still in it. */
const myTeamCall = (userId: number, device: string): number =>
  get("SELECT p.call_id id FROM team_call_people p JOIN team_calls c ON c.id=p.call_id WHERE p.user_id=? AND p.device=? AND p.left_at IS NULL AND c.ended_at IS NULL ORDER BY p.joined_at DESC LIMIT 1", userId, device)?.id ?? 0;
function teamCallGone(userId: number, call: number): Out {
  const ended = !!get("SELECT 1 FROM team_calls WHERE id=? AND ended_at IS NOT NULL", call);
  const onTeam = !!get("SELECT 1 FROM team_calls c JOIN members m ON m.project_id=c.project_id AND m.user_id=? AND m.status='active' WHERE c.id=?", userId, call);
  return { event: "team", data: { type: !onTeam ? "removed" : ended ? "ended" : "gone", call, from: null, payload: null } };
}

export async function GET(req: Request) {
  const me = await currentUser();
  // The same gate as every member page: verified at a college that is live on Connect, and set up.
  if (!me?.onboarded || !isMember(me)) return new Response("Sign in first.", { status: 401 });
  const q = new URL(req.url).searchParams;
  const device = (q.get("device") ?? "").slice(0, 40);
  if (!DEVICE.test(device)) return new Response("Bad device.", { status: 400 });

  if (q.get("poll")) {
    // The fallback: everything waiting for this tab, once. Tab-wide call signals are sent once per poll window.
    ping(me.id, device);
    const seen = new Set<number>(all("SELECT id FROM call_signals WHERE to_id=? AND to_device IS NULL AND created_at<?", me.id, now() - 4).map((r) => r.id as number));
    const call = myTeamCall(me.id, device);
    if (call) touchCall(call, me.id, device);
    return Response.json({ digest: digestFor(me.id), events: [...callSignals(me.id, device, seen), ...teamSignals(me.id, device)] }, { headers: { "Cache-Control": "no-store" } });
  }

  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined, off: (() => void) | undefined;
  const stream = new ReadableStream({
    start(controller) {
      let beats = 0, last = "", dirty = true, teamCall = 0;
      const seen = new Set<number>();
      const stop = () => { if (timer) clearInterval(timer); timer = undefined; off?.(); off = undefined; drop(me.id, device); try { controller.close(); } catch { /* closed */ } };
      const send = (event: string, data: unknown) => { try { controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { stop(); } };
      const digest = () => {
        const d: Digest = digestFor(me.id);
        const key = JSON.stringify(d);
        if (key !== last) { last = key; send("digest", d); }
      };
      // Old tab-wide call signals are history, except a ring that is still ringing: a tab opened mid-ring rings too.
      for (const r of all("SELECT s.id, s.type, c.status FROM call_signals s JOIN voice_calls c ON c.id=s.call_id WHERE s.to_id=? AND s.to_device IS NULL", me.id))
        if (!(r.type === "ring" && r.status === "ringing")) seen.add(r.id);
      off = subscribe(me.id, (e: LiveEvent) => { if (e.type === "typing") send("typing", e); else dirty = true; });
      const tick = () => {
        beats++;
        ping(me.id, device);
        for (const o of callSignals(me.id, device, seen)) send(o.event, o.data);
        for (const o of teamSignals(me.id, device)) send(o.event, o.data);
        if (beats % 5 === 0) {
          // The team call this tab is in: keep it marked present, and say so when it is over for this tab.
          const current = myTeamCall(me.id, device);
          if (current) { touchCall(current, me.id, device); sweepCall(current); }
          if (teamCall && !inCall(teamCall, me.id, device)) send("team", teamCallGone(me.id, teamCall).data);
          teamCall = myTeamCall(me.id, device);
        }
        if (dirty || beats % 5 === 0) { dirty = false; digest(); }
        if (beats % 50 === 0) { sweep(); run("DELETE FROM team_signals WHERE created_at<?", now() - 120); send("ping", beats); }
      };
      controller.enqueue(enc.encode("retry: 2000\n\n"));
      digest();
      timer = setInterval(tick, 400);
      req.signal.addEventListener("abort", stop);
    },
    cancel() { if (timer) clearInterval(timer); off?.(); drop(me.id, device); },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
}
