import { all, get, run, type Row } from "./db";
import { conversations, previewOf, unreadMessages } from "./chat";
import { shownName } from "./actors";
import { lineText } from "./identity";
import { UNREAD_WHERE, namesFor, renderTokens, tokenIds } from "./mentions";

/* The Messages hub (app/(app)/messages): every project the person is on and every direct conversation, in one list.
   Also the unread counts behind the header's messages icon, the phone's bottom bar and the tab title. */

export type Mute = "all" | "mentions" | "none";
export const MUTES: [Mute, string][] = [["all", "Every message"], ["mentions", "Only when I'm mentioned"], ["none", "Nothing"]];
export const muteOf = (projectId: number, userId: number): Mute =>
  (get("SELECT mute FROM team_prefs WHERE project_id=? AND user_id=?", projectId, userId)?.mute ?? "all") as Mute;
export function setMute(projectId: number, userId: number, mute: unknown): Mute {
  const m: Mute = mute === "mentions" || mute === "none" ? mute : "all";
  run("INSERT INTO team_prefs (project_id, user_id, mute) VALUES (?,?,?) ON CONFLICT (project_id, user_id) DO UPDATE SET mute=excluded.mute", projectId, userId, m);
  return m;
}

/* Of these teammates, who may be alerted (push, inbox) about something in a project's chat: everyone with the chat
   on "every message", and those on "only mentions" when `mentioned` includes them. "Nothing" alerts nobody, and
   nobody is alerted about something done by `from` if they blocked that person. */
export function alertable(projectId: number, userIds: number[], mentioned: Iterable<number> = [], from?: number): number[] {
  const m = new Set(mentioned);
  const mutes = new Map(all("SELECT user_id, mute FROM team_prefs WHERE project_id=?", projectId).map((r) => [r.user_id as number, r.mute as Mute]));
  const blockers = new Set(from ? all("SELECT user_id FROM blocks WHERE blocked_id=?", from).map((r) => r.user_id as number) : []);
  return userIds.filter((id) => { const v = mutes.get(id) ?? "all"; return !blockers.has(id) && (v === "all" || (v === "mentions" && m.has(id))); });
}

/* Projects the person is on now, at their own college. */
const myProjects = (userId: number): Row[] => all(
  `SELECT p.id, p.name, p.status, p.lead_id, m.role, COALESCE(r.last_id, 0) last_read, COALESCE(f.mute, 'all') mute,
     (SELECT MAX(t.id) FROM team_messages t WHERE t.project_id=p.id) top
   FROM members m JOIN users u ON u.id=m.user_id JOIN projects p ON p.id=m.project_id AND p.college_id=u.college_id
   LEFT JOIN team_reads r ON r.project_id=p.id AND r.user_id=m.user_id LEFT JOIN team_prefs f ON f.project_id=p.id AND f.user_id=m.user_id
   WHERE m.user_id=? AND m.status='active'`, userId);

/* Unread on one project for one person: messages from others after their read position (not deleted, not from
   someone they blocked), and how many of those mention them. */
function projectUnread(projectId: number, userId: number, lastRead: number) {
  const unread = get(`SELECT COUNT(*) n FROM team_messages WHERE project_id=? AND id>? AND ${UNREAD_WHERE}`, projectId, lastRead, userId, userId)?.n ?? 0;
  const mentions = get(`SELECT COUNT(*) n FROM team_mentions x JOIN team_messages t ON t.id=x.message_id
    WHERE x.user_id=? AND x.project_id=? AND x.message_id>? AND t.deleted_at IS NULL
      AND (t.user_id IS NULL OR (t.user_id<>? AND t.user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?)))`, userId, projectId, lastRead, userId, userId)?.n ?? 0;
  return { unread: unread as number, mentions: mentions as number };
}

/* The numbers on the messages icon: unread direct messages plus unread project messages. A project muted to
   "mentions" or "nothing" counts only messages that mention the person. Also the inbox count, for the tab title. */
export function unreadTotals(userId: number): { messages: number; inbox: number } {
  let team = 0;
  for (const p of myProjects(userId)) {
    if ((p.top ?? 0) <= p.last_read) continue;
    const u = projectUnread(p.id, userId, p.last_read);
    team += p.mute === "all" ? u.unread : u.mentions;
  }
  const inbox = get("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND seen=0", userId)?.n ?? 0;
  return { messages: unreadMessages(userId) + team, inbox: inbox as number };
}

/* "Mark all read" in the hub: every project chat read up to its newest message, and every direct message to the person
   marked seen (the sender sees "Seen", as when the chat is opened). Messages from people they blocked are left alone,
   since those are never counted. Returns whom to tell: projects whose read marks moved, and people whose messages
   are now seen. No publishing here: lib/realtime.ts imports this file. */
export function markAllRead(userId: number): { projects: number[]; senders: number[] } {
  const projects: number[] = [];
  for (const p of myProjects(userId)) {
    const top = p.top ?? 0;
    if (top <= p.last_read) continue;
    run("INSERT INTO team_reads (project_id, user_id, last_id) VALUES (?,?,?) ON CONFLICT (project_id, user_id) DO UPDATE SET last_id=MAX(last_id, excluded.last_id)", p.id, userId, top);
    projects.push(p.id);
  }
  const blocked = "SELECT blocked_id FROM blocks WHERE user_id=?";
  const senders = all(`SELECT DISTINCT from_id FROM messages WHERE to_id=? AND seen=0 AND from_id NOT IN (${blocked})`, userId, userId).map((r) => r.from_id as number);
  if (senders.length) run(`UPDATE messages SET seen=1 WHERE to_id=? AND seen=0 AND from_id NOT IN (${blocked})`, userId, userId);
  return { projects, senders };
}

export type HubRow = {
  key: string; kind: "project" | "dm"; id: number; name: string; picture: string | null; href: string;
  sub: string; last: { text: string; at: number; mine: boolean } | null; at: number;
  unread: number; mentions: number; mute: Mute; counts: boolean;
};

const LABEL: Record<string, string> = { image: "Photo", video: "Video", voice: "Voice note" };
const projectPreview = (r: Row | undefined, meId: number, blocked: Set<number>): HubRow["last"] => {
  if (!r) return null;
  const who = r.kind === "system" ? "" : r.user_id === meId ? "You: " : `${shownName(r.uname, r.udeleted).split(" ")[0]}: `;
  const names = r.kind === "system" ? new Map<number, string>() : namesFor(tokenIds(r.text));
  const words = renderTokens(String(r.text ?? ""), (id) => names.get(id));
  const label = r.kind === "file" ? `File: ${r.file_name ?? "file"}` : LABEL[r.kind] ?? (r.ref_kind ? `Shared a ${r.ref_kind === "task" ? "task" : "page"}` : "");
  const body = r.kind === "system" ? lineText(r)
    : r.deleted_at ? (r.deleted_kind === "lead" ? "Message removed by the lead" : r.deleted_kind === "admin" ? "Message removed by a college admin" : "Message deleted")
    : r.user_id && blocked.has(r.user_id) ? "Message from someone you blocked"
    : label && words ? `${label}: ${words}` : label || words;
  return { text: `${who}${body}`.slice(0, 140), at: r.created_at, mine: r.user_id === meId };
};

/* Everything in the hub's list, newest first. A project with no messages yet is placed by when the person joined it. */
export function hubRows(me: Row): HubRow[] {
  const rows: HubRow[] = [];
  const blocked = new Set(all("SELECT blocked_id FROM blocks WHERE user_id=?", me.id).map((r) => r.blocked_id as number));
  for (const p of myProjects(me.id)) {
    const last = get(`SELECT t.*, u.name uname, u.deleted udeleted, a.name aname, a.deleted adeleted FROM team_messages t
      LEFT JOIN users u ON u.id=t.user_id LEFT JOIN users a ON a.id=t.actor_id WHERE t.project_id=? ORDER BY t.id DESC LIMIT 1`, p.id);
    const joined = get("SELECT MAX(created_at) t FROM team_messages WHERE project_id=? AND kind='system' AND actor_id=?", p.id, me.id)?.t
      ?? get("SELECT created_at FROM projects WHERE id=?", p.id)?.created_at ?? 0;
    const u = (p.top ?? 0) > p.last_read ? projectUnread(p.id, me.id, p.last_read) : { unread: 0, mentions: 0 };
    rows.push({
      key: `p${p.id}`, kind: "project", id: p.id, name: p.name, picture: null, href: `/messages/p/${p.id}`,
      sub: p.lead_id === me.id ? "You lead it" : p.role || "Member",
      last: projectPreview(last, me.id, blocked), at: last?.created_at ?? joined, unread: u.unread, mentions: u.mentions, mute: p.mute as Mute, counts: p.mute === "all",
    });
  }
  for (const { u, last, unread } of conversations(me)) {
    rows.push({
      key: `d${u.id}`, kind: "dm", id: u.id, name: u.deleted ? "Deleted user" : u.name, picture: u.deleted ? null : u.picture ?? null, href: `/messages/${u.id}`,
      sub: u.branch || "", last: { text: `${last.from_id === me.id ? "You: " : ""}${previewOf(last)}`, at: last.created_at, mine: last.from_id === me.id },
      at: last.created_at, unread, mentions: 0, mute: "all", counts: true,
    });
  }
  return rows.sort((a, b) => b.at - a.at);
}

export type Mention = { id: number; project: number; projectName: string; from: string; text: string; at: number; unread: boolean };
/* Messages that mention the person, newest first, from projects they are on now. */
export function mentionsOf(me: Row, limit = 50): Mention[] {
  const rows = all(`SELECT t.id, t.project_id, t.text, t.created_at, p.name pname, u.name uname, u.deleted udeleted, COALESCE(r.last_id, 0) last_read
    FROM team_mentions x JOIN team_messages t ON t.id=x.message_id JOIN projects p ON p.id=t.project_id AND p.college_id=?
    JOIN members m ON m.project_id=t.project_id AND m.user_id=x.user_id AND m.status='active'
    LEFT JOIN users u ON u.id=t.user_id LEFT JOIN team_reads r ON r.project_id=t.project_id AND r.user_id=x.user_id
    WHERE x.user_id=? AND t.deleted_at IS NULL AND (t.user_id IS NULL OR (t.user_id<>? AND t.user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?)))
    ORDER BY t.id DESC LIMIT ?`, me.college_id, me.id, me.id, me.id, limit);
  const names = namesFor(rows.flatMap((r) => tokenIds(r.text)));
  return rows.map((r) => ({ id: r.id, project: r.project_id, projectName: r.pname, from: shownName(r.uname, r.udeleted), text: renderTokens(String(r.text ?? ""), (id) => names.get(id)).slice(0, 200), at: r.created_at, unread: r.id > r.last_read }));
}
