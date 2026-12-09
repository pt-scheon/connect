import { all, get, run, now } from "./db";
import { paragraphs } from "./ideas";
import { NAME } from "./identity";
import { CHECKIN, weekLabel, weekOf } from "./weeks";

export { CHECKIN, weekLabel, weekOf };

/* The team chat line a check-in puts there, at most once a week per person. */
export const CHECKED_IN = `${NAME} checked in for the week`;
export function toldTeamThisWeek(projectId: number, userId: number): boolean {
  const monday = weekOf() * 86400 - 19800; // midnight India time, as a moment
  return !!get("SELECT 1 FROM team_messages WHERE project_id=? AND kind='system' AND actor_id=? AND text=? AND created_at>=?", projectId, userId, CHECKED_IN, monday);
}

/* Weekly check-ins: once a week each teammate writes what they did, what they will do next and what they are stuck on.
   Only the team reads them. Anyone at the college sees the team's pulse: how many checked in this week and for how
   many weeks in a row someone has, which is a hard thing to fake without working. */

export type Checkin = { id: number; user: { id: number; name: string; picture: string | null }; week: number; done: string; next: string; stuck: string; at: number; edited: boolean };
export type CheckinWeek = { week: number; label: string; entries: Checkin[] };
export type Pulse = { week: number; team: number; checkedIn: number; streak: number; weeks: { week: number; n: number }[] };

/* The team's check-ins, newest week first, for the last `weeks` weeks (this one included, even when it is empty). */
export function checkinsOf(projectId: number, weeks = CHECKIN.weeks): CheckinWeek[] {
  const w = weekOf(), from = w - 7 * (weeks - 1);
  const rows = all(`SELECT c.*, u.name, u.picture, u.deleted FROM checkins c JOIN users u ON u.id=c.user_id
    WHERE c.project_id=? AND c.week>=? ORDER BY c.week DESC, c.created_at`, projectId, from);
  const out: CheckinWeek[] = [];
  for (let k = w; k >= from; k -= 7) {
    const entries = rows.filter((r) => r.week === k).map((r) => ({
      id: r.id, week: r.week, done: r.done, next: r.next, stuck: r.stuck, at: r.updated_at, edited: r.updated_at - r.created_at > 60,
      user: { id: r.user_id, name: r.deleted ? "Deleted user" : String(r.name), picture: r.deleted ? null : r.picture ?? null },
    }));
    if (entries.length || k === w) out.push({ week: k, label: weekLabel(k), entries });
  }
  return out;
}

/* This person's check-in for this week, if they wrote one. */
export const myCheckin = (projectId: number, userId: number) =>
  get("SELECT * FROM checkins WHERE project_id=? AND user_id=? AND week=?", projectId, userId, weekOf()) ?? null;

/* Writes or rewrites this person's check-in for this week. All three empty removes it. `first` says it is new this week. */
export function saveCheckin(projectId: number, userId: number, d: { done?: unknown; next?: unknown; stuck?: unknown }): { first: boolean; removed: boolean } | { error: string } {
  const done = paragraphs(d.done, CHECKIN.max), next = paragraphs(d.next, CHECKIN.max), stuck = paragraphs(d.stuck, CHECKIN.max);
  const w = weekOf(), had = myCheckin(projectId, userId);
  if (!done && !next && !stuck) {
    if (had) run("DELETE FROM checkins WHERE id=?", had.id);
    return had ? { first: false, removed: true } : { error: "Write at least one line." };
  }
  if (had) run("UPDATE checkins SET done=?, next=?, stuck=?, updated_at=? WHERE id=?", done, next, stuck, now(), had.id);
  else run("INSERT INTO checkins (project_id, user_id, week, done, next, stuck, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)", projectId, userId, w, done, next, stuck, now(), now());
  return { first: !had, removed: false };
}

/* The team's pulse, from counts only. A streak counts weeks in a row with at least one check-in, ending this week, or
   last week while this one is still young. */
export function pulseOf(projectId: number): Pulse {
  const w = weekOf();
  const counts = new Map(all("SELECT week, COUNT(DISTINCT user_id) n FROM checkins WHERE project_id=? AND week>=? GROUP BY week", projectId, w - 7 * 52)
    .map((r) => [r.week as number, r.n as number]));
  const team = (get("SELECT COUNT(*) n FROM members WHERE project_id=? AND status='active'", projectId)?.n ?? 0) as number;
  const checkedIn = (get(`SELECT COUNT(DISTINCT c.user_id) n FROM checkins c JOIN members m ON m.project_id=c.project_id AND m.user_id=c.user_id AND m.status='active'
    WHERE c.project_id=? AND c.week=?`, projectId, w)?.n ?? 0) as number;
  let streak = 0;
  for (let k = counts.get(w) ? w : w - 7; counts.get(k); k -= 7) streak++;
  const weeks = Array.from({ length: CHECKIN.weeks }, (_, i) => w - 7 * (CHECKIN.weeks - 1 - i)).map((k) => ({ week: k, n: counts.get(k) ?? 0 }));
  return { week: w, team, checkedIn, streak, weeks };
}
