import { all, get, run, now, type Row } from "./db";
import { lineText, projectScrub, shownName } from "./actors";
import { isMember } from "./college";
import { publishTeam } from "./realtime";

/* Team chat: one group conversation per project. Only its current team can read or write it; someone who leaves
   loses access, and nobody else (admins included) can open it. Each message shows who sent it with their role on
   the project, the way group chats show tags. Joins and departures appear as system lines. */

export type TeamFile = { key: string; name: string; type: string; size: number; w: number | null; h: number | null };
export type TeamMsg = {
  id: number; mine: boolean; kind: "text" | "image" | "system"; text: string; created_at: number;
  from: { id: number; name: string; picture: string | null; role: string; lead: boolean; gone: boolean } | null;
  file: TeamFile | null;
};

export const onTeam = (projectId: number, userId: number) =>
  !!get("SELECT 1 FROM members WHERE project_id=? AND user_id=? AND status='active'", projectId, userId);

/* The project, if this person is on its current team at their own college; otherwise null. Every team space page checks this. */
export const teamProject = (projectId: number, me: Row): Row | null => {
  const p = get("SELECT id, name FROM projects WHERE id=? AND college_id=?", projectId, me.college_id);
  return p && onTeam(p.id, me.id) ? p : null;
};

/* The one check behind every team space action, API and stream: signed in, onboarded, a verified member of an open
   college, and on the project's current team at that same college. Admins get no exception. The id from the browser
   is only a number to look up; nothing else it says is trusted. */
export function teamAccess(me: Row | null | undefined, projectId: unknown): { me: Row; p: Row } | null {
  if (!me?.onboarded || me.deleted || me.suspended || !isMember(me)) return null;
  const p = teamProject(Math.trunc(Number(projectId)) || 0, me);
  return p ? { me, p } : null;
}

/* Everyone on the team now, except `except`: who hears about a new message, call or change. Asked again each time,
   so someone who left or was removed is never told anything more. */
export const teamRecipients = (projectId: number, except: number): number[] =>
  all("SELECT user_id FROM members WHERE project_id=? AND status='active' AND user_id<>?", projectId, except).map((r) => r.user_id as number);

const SELECT = `SELECT t.*, u.name, u.picture, u.deleted, m.role, m.status mstatus, p.lead_id, a.name actor_name, a.deleted actor_deleted
  FROM team_messages t JOIN projects p ON p.id=t.project_id
  LEFT JOIN users u ON u.id=t.user_id LEFT JOIN members m ON m.project_id=t.project_id AND m.user_id=t.user_id
  LEFT JOIN users a ON a.id=t.actor_id`;

function shape(rows: Row[], projectId: number, meId: number): TeamMsg[] {
  // Old system lines that could not be matched to a person still hide an anonymous teammate's real name.
  let scrub: ((s: string) => string) | undefined;
  const scrubber = () => (scrub ??= projectScrub(projectId));
  return rows.map((r) => ({
    id: r.id, mine: r.user_id === meId, kind: r.kind,
    text: r.kind === "system" ? lineText(r, r.actor_id ? shownName(r.actor_name, r.actor_deleted) : null, r.body == null ? scrubber() : undefined) : r.text,
    created_at: r.created_at,
    from: r.user_id ? {
      id: r.user_id, name: r.deleted ? "Deleted user" : r.name ?? "Someone", picture: r.deleted ? null : r.picture ?? null,
      role: r.role || "Member", lead: r.user_id === r.lead_id, gone: r.mstatus !== "active",
    } : null,
    file: r.file_key ? { key: r.file_key, name: r.file_name, type: r.file_type, size: r.file_size, w: r.file_w, h: r.file_h } : null,
  }));
}

/* One page of the chat, oldest first.
   - after: the messages right after that id, `limit` at most, and whether more follow. Polling pages forward from
     the last message shown, so nothing is skipped however far behind a tab is.
   - before: the `limit` messages just before that id, and whether older ones exist ("load earlier").
   - neither: the newest `limit`, and whether older ones exist. */
export function teamPage(projectId: number, meId: number, o: { after?: number; before?: number; limit?: number } = {}): { messages: TeamMsg[]; more: boolean; older: boolean } {
  const limit = Math.max(1, Math.min(500, Math.trunc(o.limit ?? 100)));
  if (o.after && o.after > 0) {
    const rows = all(`${SELECT} WHERE t.project_id=? AND t.id>? ORDER BY t.id LIMIT ?`, projectId, o.after, limit + 1);
    return { messages: shape(rows.slice(0, limit), projectId, meId), more: rows.length > limit, older: true };
  }
  const rows = o.before && o.before > 0
    ? all(`${SELECT} WHERE t.project_id=? AND t.id<? ORDER BY t.id DESC LIMIT ?`, projectId, o.before, limit + 1)
    : all(`${SELECT} WHERE t.project_id=? ORDER BY t.id DESC LIMIT ?`, projectId, limit + 1);
  return { messages: shape(rows.slice(0, limit).reverse(), projectId, meId), more: false, older: rows.length > limit };
}

/* Messages after `after`, oldest first (the next page, with no gaps), or the newest `limit` when `after` is 0. */
export function teamMessages(projectId: number, meId: number, after = 0, limit = 200): TeamMsg[] {
  return teamPage(projectId, meId, after > 0 ? { after, limit } : { limit }).messages;
}

/* A line from Connect itself. With `actor`, `text` is the rest of the line after that person's name ("joined the
   team as Backend"): the name is added when the line is shown, so it is always the one they have now. */
export function systemLine(projectId: number, text: string, actor?: number | null) {
  const t = text.slice(0, 200);
  if (actor) run("INSERT INTO team_messages (project_id, user_id, text, kind, actor_id, body, created_at) VALUES (?,NULL,?,'system',?,?,?)", projectId, t, actor, t, now());
  else run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,?,'system',?)", projectId, t, now());
  publishTeam(projectId, actor ? [actor] : []);
}

/* Marks the chat read up to `upTo` (default: everything). Never moves the read position back. */
export function markTeamRead(projectId: number, userId: number, upTo?: number) {
  const top = upTo ?? get("SELECT MAX(id) n FROM team_messages WHERE project_id=?", projectId)?.n ?? 0;
  const r = run("INSERT INTO team_reads (project_id, user_id, last_id) VALUES (?,?,?) ON CONFLICT (project_id, user_id) DO UPDATE SET last_id=MAX(last_id, excluded.last_id) WHERE excluded.last_id>last_id", projectId, userId, top);
  // The person's other tabs drop the unread count; teammates' screens can show who has seen what.
  if (r.changes) publishTeam(projectId);
}

/* Messages from teammates this person has not seen yet. */
export function unreadTeam(projectId: number, userId: number): number {
  const seen = get("SELECT last_id FROM team_reads WHERE project_id=? AND user_id=?", projectId, userId)?.last_id ?? 0;
  return get("SELECT COUNT(*) n FROM team_messages WHERE project_id=? AND id>? AND (user_id IS NULL OR user_id<>?)", projectId, seen, userId)?.n ?? 0;
}

/* The team, lead first, with their roles: the chat's header. */
export const teamOf = (projectId: number): Row[] => all(
  `SELECT u.id, u.name, u.picture, m.role, (u.id=p.lead_id) lead FROM members m JOIN users u ON u.id=m.user_id JOIN projects p ON p.id=m.project_id
   WHERE m.project_id=? AND m.status='active' ORDER BY lead DESC, m.rowid`, projectId);
