import { all, get, run, now, type Row } from "./db";
import { emailNote } from "./mail";
import { collegeScrub, lineText, nameOf, projectScrub, shownName } from "./actors";
import { publish } from "./realtime";

/* An entry in someone's inbox. With `actor`, `text` is the rest of the line after that person's name ("sent you a
   message"): the name is added when the entry is shown, so an alias or "Deleted user" replaces it later. The email
   goes out now, with the name the person has now. */
export function notify(userId: number, text: string, href: string, actor?: number | null) {
  if (actor) run("INSERT INTO notifications (user_id, text, href, actor_id, body, created_at) VALUES (?,?,?,?,?,?)", userId, text, href, actor, text, now());
  else run("INSERT INTO notifications (user_id, text, href, created_at) VALUES (?,?,?,?)", userId, text, href, now());
  emailNote(userId, actor ? `${nameOf(actor)} ${text}` : text, href);
  publish([userId]);
}

/* Someone's inbox entries, newest first, with each line put together from the names people have now. */
export function inboxRows(userId: number, limit = 60): Row[] {
  const rows = all(`SELECT n.*, a.name actor_name, a.deleted actor_deleted FROM notifications n LEFT JOIN users a ON a.id=n.actor_id
    WHERE n.user_id=? ORDER BY n.created_at DESC, n.id DESC LIMIT ?`, userId, limit);
  let scrub: ((s: string) => string) | undefined;
  const scrubber = () => (scrub ??= collegeScrub(get("SELECT college_id FROM users WHERE id=?", userId)?.college_id));
  return rows.map((n) => ({ ...n, text: lineText(n, n.actor_id ? shownName(n.actor_name, n.actor_deleted) : null, n.body == null ? scrubber() : undefined) }));
}

/* A line on a project's timeline. kind "event" is written by the app, "post" by a teammate. `named`: the line is about
   `userId` and `text` is the rest after their name ("joined as Backend"); the name is added when it is shown. */
export function logUpdate(projectId: number, userId: number | null, text: string, kind: "event" | "post" = "event", named = false) {
  if (named && userId) run("INSERT INTO updates (project_id, user_id, kind, text, body, created_at) VALUES (?,?,?,?,?,?)", projectId, userId, kind, text, text, now());
  else run("INSERT INTO updates (project_id, user_id, kind, text, created_at) VALUES (?,?,?,?,?)", projectId, userId, kind, text, now());
  if (kind === "post" || FOLLOWED.test(text)) tellFollowers(projectId, userId, text);
}

/* Timeline rows as shown: event lines about a person get the name that person has now. */
export function updateLines(rows: Row[]): Row[] {
  const scrubs = new Map<number, (s: string) => string>();
  const scrubOf = (pid: number) => scrubs.get(pid) ?? scrubs.set(pid, projectScrub(pid)).get(pid)!;
  return rows.map((x) => (x.kind === "post" ? x : { ...x, text: lineText(x, x.body != null ? shownName(x.uname, x.udeleted) : null, x.body == null ? scrubOf(x.project_id) : undefined) }));
}

/* The moments worth telling followers about; renames, joins and reviewer notes stay on the timeline only. */
const FOLLOWED = /^(Milestone done|Sent for review|Shipped|Dropped|Reviewers sent it back)/;
function tellFollowers(projectId: number, actor: number | null, text: string) {
  const p = get("SELECT name FROM projects WHERE id=? AND hidden=0", projectId);
  if (!p) return;
  const short = text.length > 90 ? text.slice(0, 87) + "..." : text;
  // Teammates already hear about their own project; only outsiders who follow it are told here.
  for (const f of all(
    "SELECT f.user_id FROM follows f JOIN users u ON u.id=f.user_id WHERE f.project_id=? AND u.deleted=0 AND u.suspended=0 AND u.follow_notes=1 AND f.user_id NOT IN (SELECT user_id FROM members WHERE project_id=? AND status='active')",
    projectId, projectId))
    if (f.user_id !== actor) notify(f.user_id, `${p.name}: ${short}`, `/projects/${projectId}`);
}

/* Simple per-person rate limit, kept in memory. Good for one server; swap for Redis if you run several. */
const hits = new Map<string, number[]>();
export function allow(key: string, max: number, perSeconds: number): boolean {
  const t = Date.now(), from = t - perSeconds * 1000;
  const list = (hits.get(key) ?? []).filter((x) => x > from);
  if (list.length >= max) return hits.set(key, list), false;
  list.push(t);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => x > from)) hits.delete(k);
  return true;
}

export function timeAgo(t: number): string {
  const s = Math.max(1, now() - t);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(t * 1000).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

/* The visitor's address as the host in front of us reports it. Only used to slow down floods, never stored. */
export const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60) || "unknown";

/* "Chrome on Windows" from a browser's user-agent line. Rough on purpose: enough for someone to recognise their own device. */
export function deviceName(ua: string | null | undefined): string {
  const u = String(ua || "");
  const os = /iPhone|iPad|iPod/.test(u) ? "iPhone or iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X|Macintosh/.test(u) ? "Mac" : /CrOS/.test(u) ? "Chromebook" : /Linux/.test(u) ? "Linux" : "";
  const br = /Edg\//.test(u) ? "Edge" : /OPR\/|Opera/.test(u) ? "Opera" : /Firefox\/|FxiOS/.test(u) ? "Firefox" : /Chrome\/|CriOS/.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "";
  return br && os ? `${br} on ${os}` : br || os || "an unknown device";
}
