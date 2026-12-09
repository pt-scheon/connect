import { all, get, run, now, type Row } from "./db";
import { notify } from "./notify";

/* Club plans people can say they are going to, a "coming up" list for the whole college, and a calendar file for each
   plan. A plan's `day` is midnight India time of the day it happens, in seconds. */
const DAY = 86400, IST = 19800;
export type Going = { n: number; mine: boolean; faces: { id: number; name: string; picture: string | null }[] };
export type UpcomingPlan = { id: number; club: { id: number; name: string }; title: string; about: string; place: string; day: number; going: Going };

/* A plan of an active club at the person's college, still today or later. */
const livePlan = (me: Row, planId: number): Row | undefined => get(
  `SELECT p.*, c.name club_name FROM club_plans p JOIN clubs c ON c.id=p.club_id
   WHERE p.id=? AND c.college_id=? AND c.status='active' AND p.day>=?`, Math.trunc(Number(planId)) || 0, me.college_id, now() - DAY);

/* "Going" on or off for one plan. */
export function rsvp(me: Row, planId: number, on: boolean): { going: number; on: boolean } | { error: string } {
  const p = livePlan(me, planId);
  if (!p) return { error: "That plan is over or was removed." };
  if (on) run("INSERT OR IGNORE INTO plan_rsvps (plan_id, user_id, created_at) VALUES (?,?,?)", p.id, me.id, now());
  else run("DELETE FROM plan_rsvps WHERE plan_id=? AND user_id=?", p.id, me.id);
  return { going: countGoing(p.id), on };
}
const countGoing = (planId: number) => (get("SELECT COUNT(*) n FROM plan_rsvps r JOIN users u ON u.id=r.user_id AND u.deleted=0 AND u.suspended=0 WHERE r.plan_id=?", planId)?.n ?? 0) as number;

/* Who is going to each of these plans: a count, whether this person is, and a few faces. */
export function goingTo(planIds: number[], meId: number): Map<number, Going> {
  const ids = planIds.map((x) => Math.trunc(Number(x))).filter((x) => x > 0);
  const out = new Map<number, Going>(ids.map((id) => [id, { n: 0, mine: false, faces: [] }]));
  if (!ids.length) return out;
  for (const r of all(`SELECT r.plan_id, u.id, u.name, u.picture FROM plan_rsvps r JOIN users u ON u.id=r.user_id AND u.deleted=0 AND u.suspended=0
    WHERE r.plan_id IN (${ids.join(",")}) ORDER BY (u.id=?) DESC, r.created_at`, meId)) {
    const g = out.get(r.plan_id)!;
    g.n++;
    if (r.id === meId) g.mine = true;
    if (g.faces.length < 5) g.faces.push({ id: r.id, name: r.name, picture: r.picture ?? null });
  }
  return out;
}

/* Every active club's plans at the college from today until `days` ahead, soonest first. */
export function comingUp(me: Row, days = 14): UpcomingPlan[] {
  const today = Math.floor((now() + IST) / DAY) * DAY - IST;
  const rows = all(`SELECT p.*, c.name club_name FROM club_plans p JOIN clubs c ON c.id=p.club_id
    WHERE c.college_id=? AND c.status='active' AND p.day>=? AND p.day<? ORDER BY p.day, p.id LIMIT 30`, me.college_id, today, today + days * DAY);
  const going = goingTo(rows.map((r) => r.id), me.id);
  return rows.map((r) => ({ id: r.id, club: { id: r.club_id, name: r.club_name }, title: r.title, about: r.about ?? "", place: r.place ?? "", day: r.day, going: going.get(r.id)! }));
}

/* A plan is being removed: tell the people going to it (not whoever removed it), then forget their answers. */
export function cancelRsvps(planId: number, by: number, clubName: string, title: string, day: number) {
  const when = new Date((day + IST) * 1000).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  for (const r of all("SELECT user_id FROM plan_rsvps WHERE plan_id=? AND user_id<>?", planId, by))
    notify(r.user_id, `${clubName} called off “${title.slice(0, 60)}” on ${when}`, "/clubs");
  run("DELETE FROM plan_rsvps WHERE plan_id=?", planId);
}

/* ---------- calendar file (RFC 5545) ---------- */

/* Text in a calendar line: backslashes, semicolons, commas and line breaks escaped. */
export const icsText = (s: unknown) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
/* Lines longer than 75 bytes continue on the next line after a space, never splitting a character. */
export function icsFold(line: string): string {
  const out: string[] = [];
  let cur = "", bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const ymd = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10).replace(/-/g, "");
const stamp = (t: number) => new Date(t * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/* A one-event calendar for a plan: an all-day event on its day, where it is, and a link back to the club. */
export function planIcs(p: { id: number; title: string; about?: string; place?: string; day: number; club_id: number; club_name: string }, base: string, host: string): string {
  const link = `${base}/clubs/${p.club_id}#plans`;
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Connect//Club plans//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:plan-${p.id}@${icsText(host)}`,
    `DTSTAMP:${stamp(now())}`,
    `DTSTART;VALUE=DATE:${ymd(p.day)}`,
    `DTEND;VALUE=DATE:${ymd(p.day + DAY)}`,
    `SUMMARY:${icsText(`${p.title} · ${p.club_name}`)}`,
    ...(p.place ? [`LOCATION:${icsText(p.place)}`] : []),
    `DESCRIPTION:${icsText([p.about, `Plan of ${p.club_name} on Connect: ${link}`].filter(Boolean).join("\n\n"))}`,
    `URL:${link.replace(/[\u0000-\u001f\u007f\s]/g, "")}`,
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.map(icsFold).join("\r\n") + "\r\n";
}

/* The plan behind a calendar download, if this person can see it. */
export const planForIcs = (me: Row, planId: number): Row | undefined => get(
  `SELECT p.*, c.name club_name FROM club_plans p JOIN clubs c ON c.id=p.club_id WHERE p.id=? AND c.college_id=? AND c.status='active'`,
  Math.trunc(Number(planId)) || 0, me.college_id);
