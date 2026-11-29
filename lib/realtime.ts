import { all, get } from "./db";
import { unreadTotals } from "./hub";

/* Live updates, one stream per browser tab (app/api/live). Two parts:
   - A bus in this server process: whatever changes something (a message, a read, a task, someone leaving a team)
     tells the people it concerns at once, and their open streams send them a fresh "digest".
   - The digest: a few numbers that change whenever anything a person can see changes (the newest message id they can
     read, the newest task change on their teams, their inbox, which teams they are on, which team calls are on).
     Streams also check it every two seconds, so a change the bus missed still arrives, and a tab that reconnects
     compares it with what it has and fetches the rest by cursor. Nothing here carries the content itself: screens
     fetch that through the usual permission checks.
   Kept on globalThis: route handlers and server actions are bundled separately but run in this one process. */

export type LiveEvent = { type: "digest" } | { type: "typing"; project?: number; peer?: number; user: number; name: string };
type Listener = (e: LiveEvent) => void;
const g = globalThis as unknown as { __connectBus?: Map<number, Set<Listener>> };
const bus = (g.__connectBus ??= new Map());

export function subscribe(userId: number, fn: Listener): () => void {
  const set = bus.get(userId) ?? bus.set(userId, new Set()).get(userId)!;
  set.add(fn);
  return () => { set.delete(fn); if (!set.size) bus.delete(userId); };
}
/* Tells these people's open tabs that something changed (or passes on a typing note). Never throws. */
export function publish(userIds: Iterable<number>, e: LiveEvent = { type: "digest" }) {
  for (const id of new Set(userIds)) for (const fn of bus.get(id) ?? []) { try { fn(e); } catch { /* a closed stream */ } }
}
/* Everyone on a project's team now, plus anyone named in `also` (someone who just left or was removed). */
export function publishTeam(projectId: number, also: number[] = [], e: LiveEvent = { type: "digest" }) {
  publish([...all("SELECT user_id FROM members WHERE project_id=? AND status='active'", projectId).map((r) => r.user_id as number), ...also], e);
}

export type Digest = {
  dm: number; team: number; edits: number; tasks: number; inbox: number; reads: number;
  teams: string; calls: string;
  unread: { messages: number; inbox: number };
};

/* The digest for one person. A handful of indexed lookups; streams call it every two seconds. */
export function digestFor(userId: number): Digest {
  const projects = all("SELECT m.project_id id FROM members m JOIN users u ON u.id=m.user_id JOIN projects p ON p.id=m.project_id AND p.college_id=u.college_id WHERE m.user_id=? AND m.status='active' ORDER BY m.project_id", userId).map((r) => r.id as number);
  const list = projects.join(",") || "0";
  const max = (sql: string, ...a: unknown[]) => (get(sql, ...a)?.n ?? 0) as number;
  const calls = projects.length
    ? all(`SELECT c.id, COUNT(p.user_id) n FROM team_calls c LEFT JOIN team_call_people p ON p.call_id=c.id AND p.left_at IS NULL
           WHERE c.project_id IN (${list}) AND c.ended_at IS NULL GROUP BY c.id ORDER BY c.id`).map((r) => `${r.id}:${r.n}`).join(",")
    : "";
  return {
    dm: Math.max(max("SELECT MAX(id) n FROM messages WHERE to_id=?", userId), max("SELECT MAX(id) n FROM messages WHERE from_id=?", userId)),
    team: projects.length ? max(`SELECT MAX(id) n FROM team_messages WHERE project_id IN (${list})`) : 0,
    // Rises when a message on their teams is edited, deleted or reacted to (lib/teamchat.ts rev).
    edits: projects.length ? max(`SELECT MAX(rev) n FROM team_messages WHERE project_id IN (${list})`) : 0,
    tasks: projects.length ? max(`SELECT MAX(id) n FROM team_task_events WHERE project_id IN (${list})`) : 0,
    inbox: max("SELECT MAX(id) n FROM notifications WHERE user_id=?", userId),
    // Read positions on the person's teams and the "seen" marks on their own direct messages: for unread counts and "seen".
    reads: (projects.length ? max(`SELECT SUM(last_id) n FROM team_reads WHERE project_id IN (${list})`) : 0)
      + max("SELECT COUNT(*) n FROM messages WHERE (from_id=? OR to_id=?) AND seen=1", userId, userId),
    teams: projects.join(","), calls,
    unread: unreadTotals(userId),
  };
}
