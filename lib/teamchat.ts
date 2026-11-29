import { all, get, run, now, db, type Row } from "./db";
import { lineText, projectScrub, shownName } from "./actors";
import { isMember } from "./college";
import { publishTeam } from "./realtime";
import { remove as removeFile } from "./files";
import { TOKEN, UNREAD_WHERE, marks, namesFor, renderTokens, tokenIds } from "./mentions";
export { UNREAD_WHERE, namesFor, plainText, renderTokens, tokenIds } from "./mentions";

/* Team chat: one group conversation per project. Only its current team can read or write it; someone who leaves
   loses access, and nobody else (admins included) can open it. Each message shows who sent it with their role on
   the project, the way group chats show tags. Joins and departures appear as system lines.

   What a message can carry, all checked here rather than trusted from the browser:
   - @mentions, stored as ids: "@[12]" for a person and "@[team]" for everyone, never as names. They are shown with
     the name the person has now (their alias while anonymous), and team_mentions lists who was mentioned.
   - A quoted reply (reply_to), a photo, video, voice note or file, and a task or note it points to (shown as a card
     with that task's current state).
   - Reactions from a small set, edits (marked "edited") and deletions (a visible "deleted" line, never silent).
   Edits, deletions and reactions raise the message's `rev`, so open chats fetch what changed after the last one. */

import { REACTIONS } from "./reactions";
export { REACTIONS } from "./reactions";
export type MsgKind = "text" | "image" | "video" | "voice" | "file" | "system";
export type TeamFile = { key: string; name: string; type: string; size: number; w: number | null; h: number | null; secs: number | null };
export type Reaction = { emoji: string; count: number; mine: boolean; who: string[] };
export type TeamReply = { id: number; from: string; text: string; gone: boolean };
export type TeamCard = { kind: "task" | "note"; id: number; title: string; status: string; sub: string; href: string; gone: boolean };
export type TeamMsg = {
  id: number; mine: boolean; kind: MsgKind; text: string; created_at: number;
  from: { id: number; name: string; picture: string | null; role: string; lead: boolean; gone: boolean } | null;
  file: TeamFile | null;
  /* Names for the @[id] mentions in `text`, as shown now. */
  names: Record<number, string>;
  reply: TeamReply | null; edited: boolean; deleted: "own" | "lead" | "admin" | null;
  reactions: Reaction[]; mentionsMe: boolean; card: TeamCard | null;
  /* Sent by someone the reader blocked: the chat folds it away until they choose to see it. */
  blocked: boolean;
  /* The id the sender's browser gave it (only to the sender), so a pending copy on their screen can be matched. */
  cid: string | null;
  rev: number;
};
export type SearchHit = { id: number; from: string; text: string; at: number };

export const onTeam = (projectId: number, userId: number) =>
  !!get("SELECT 1 FROM members WHERE project_id=? AND user_id=? AND status='active'", projectId, userId);

/* The project, if this person is on its current team at their own college; otherwise null. Every team space page checks this. */
export const teamProject = (projectId: number, me: Row): Row | null => {
  const p = get("SELECT id, name, lead_id FROM projects WHERE id=? AND college_id=?", projectId, me.college_id);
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

/* Keeps "@[id]" only for people who are or were on this team (anyone else becomes "@someone"), and returns who is
   mentioned: people on the team now, other than the writer. "@[team]" mentions everyone on it now. */
function cleanMentions(projectId: number, meId: number, text: string): { text: string; mentioned: number[] } {
  const members = all("SELECT user_id, status FROM members WHERE project_id=?", projectId);
  const ever = new Set(members.map((m) => m.user_id as number));
  const current = new Set(members.filter((m) => m.status === "active").map((m) => m.user_id as number));
  const out = new Set<number>();
  const cleaned = text.replace(TOKEN, (_, x: string) => {
    if (x === "team") { for (const id of current) if (id !== meId) out.add(id); return "@[team]"; }
    const id = Number(x);
    if (!ever.has(id)) return "@someone";
    if (current.has(id) && id !== meId) out.add(id);
    return `@[${id}]`;
  });
  return { text: cleaned, mentioned: [...out] };
}

/* ---------- cards: a task or note a message points to ---------- */
const LINK = /\/projects\/(\d+)\/(?:tasks\?(?:[^\s#]*&)?task=(\d+)|notes\/(\d+))/;
export type Ref = { kind: "task" | "note"; id: number };
/* A task or note of this project, or null. */
export function validRef(projectId: number, kind: unknown, id: unknown): Ref | null {
  const n = Math.trunc(Number(id)) || 0;
  if (kind === "task") return get("SELECT 1 FROM team_tasks WHERE id=? AND project_id=?", n, projectId) ? { kind, id: n } : null;
  if (kind === "note") return get("SELECT 1 FROM team_notes WHERE id=? AND project_id=?", n, projectId) ? { kind, id: n } : null;
  return null;
}
/* A link in the text to one of this project's tasks or notes. */
function findRef(projectId: number, text: string): Ref | null {
  const m = text.match(LINK);
  if (!m || Number(m[1]) !== projectId) return null;
  return m[2] ? validRef(projectId, "task", m[2]) : validRef(projectId, "note", m[3]);
}
export const STATUS_LABEL: Record<string, string> = { todo: "To do", doing: "Doing", blocked: "Blocked", review: "In review", done: "Done" };
const dueText = (day: number | null) =>
  day == null ? "" : `due ${new Date(day * 86400 * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}`;
/* The current state of these tasks and notes, keyed "task:12" / "note:3". */
export function cardsFor(projectId: number, refs: Ref[]): Map<string, TeamCard> {
  const out = new Map<string, TeamCard>();
  const tasks = [...new Set(refs.filter((r) => r.kind === "task").map((r) => r.id))], notes = [...new Set(refs.filter((r) => r.kind === "note").map((r) => r.id))];
  const found = new Set<string>();
  if (tasks.length) for (const t of all(`SELECT t.id, t.title, t.status, t.due, t.deleted_at, u.name, u.deleted FROM team_tasks t LEFT JOIN users u ON u.id=t.assignee_id
      WHERE t.project_id=? AND t.id IN (${marks(tasks.length)})`, projectId, ...tasks)) {
    found.add(`task:${t.id}`);
    out.set(`task:${t.id}`, {
      kind: "task", id: t.id, title: t.title, status: t.deleted_at ? "Deleted" : STATUS_LABEL[t.status] ?? t.status,
      sub: [t.name ? shownName(t.name, t.deleted) : "", dueText(t.due)].filter(Boolean).join(" · "),
      href: `/projects/${projectId}/tasks?task=${t.id}`, gone: !!t.deleted_at,
    });
  }
  if (notes.length) for (const n of all(`SELECT id, title, icon, deleted_at FROM team_notes WHERE project_id=? AND id IN (${marks(notes.length)})`, projectId, ...notes)) {
    found.add(`note:${n.id}`);
    out.set(`note:${n.id}`, {
      kind: "note", id: n.id, title: `${n.icon ? `${n.icon} ` : ""}${n.title || "Untitled"}`, status: n.deleted_at ? "In the trash" : "Page",
      sub: "", href: `/projects/${projectId}/notes/${n.id}`, gone: !!n.deleted_at,
    });
  }
  for (const r of refs) if (!found.has(`${r.kind}:${r.id}`))
    out.set(`${r.kind}:${r.id}`, { kind: r.kind, id: r.id, title: r.kind === "task" ? "A task" : "A page", status: "Deleted", sub: "", href: "", gone: true });
  return out;
}

/* ---------- reading ---------- */
const SELECT = `SELECT t.*, u.name, u.picture, u.deleted, m.role, m.status mstatus, p.lead_id, a.name actor_name, a.deleted actor_deleted
  FROM team_messages t JOIN projects p ON p.id=t.project_id
  LEFT JOIN users u ON u.id=t.user_id LEFT JOIN members m ON m.project_id=t.project_id AND m.user_id=t.user_id
  LEFT JOIN users a ON a.id=t.actor_id`;

/* What a quoted message says in one line. */
function quoteText(r: Row, names: Map<number, string>): string {
  if (r.deleted_at) return "";
  const t = renderTokens(r.text ?? "", (id) => names.get(id));
  const label = r.kind === "image" ? "Photo" : r.kind === "video" ? "Video" : r.kind === "voice" ? "Voice note" : r.kind === "file" ? `File: ${r.file_name ?? "file"}` : "";
  return (label && t ? `${label}: ${t}` : label || t).slice(0, 160);
}

function shape(rows: Row[], projectId: number, meId: number): TeamMsg[] {
  if (!rows.length) return [];
  // Old system lines that could not be matched to a person still hide an anonymous teammate's real name.
  let scrub: ((s: string) => string) | undefined;
  const scrubber = () => (scrub ??= projectScrub(projectId));
  const ids = rows.map((r) => r.id as number);

  const reactions = new Map<number, Reaction[]>();
  for (const r of all(`SELECT x.message_id, x.emoji, x.user_id, u.name, u.deleted FROM team_reactions x LEFT JOIN users u ON u.id=x.user_id
      WHERE x.message_id IN (${marks(ids.length)}) ORDER BY x.created_at`, ...ids)) {
    const list = reactions.get(r.message_id) ?? reactions.set(r.message_id, []).get(r.message_id)!;
    let e = list.find((y) => y.emoji === r.emoji);
    if (!e) list.push(e = { emoji: r.emoji, count: 0, mine: false, who: [] });
    e.count++;
    if (r.user_id === meId) e.mine = true;
    e.who.push(shownName(r.name, r.deleted));
  }
  const order = (e: Reaction) => (REACTIONS as readonly string[]).indexOf(e.emoji);
  const mentionsMe = new Set(all(`SELECT message_id FROM team_mentions WHERE user_id=? AND message_id IN (${marks(ids.length)})`, meId, ...ids).map((r) => r.message_id as number));
  const replyIds = [...new Set(rows.map((r) => r.reply_to as number).filter(Boolean))];
  const quoted = new Map<number, Row>(replyIds.length
    ? all(`SELECT t.id, t.user_id, t.text, t.kind, t.deleted_at, t.file_name, u.name, u.deleted FROM team_messages t LEFT JOIN users u ON u.id=t.user_id
        WHERE t.project_id=? AND t.id IN (${marks(replyIds.length)})`, projectId, ...replyIds).map((r) => [r.id as number, r])
    : []);
  const mentioned = new Set<number>();
  for (const r of rows) if (r.kind !== "system") for (const id of tokenIds(r.text)) mentioned.add(id);
  for (const q of quoted.values()) for (const id of tokenIds(q.text)) mentioned.add(id);
  const names = namesFor(mentioned);
  const refs: Ref[] = rows.filter((r) => r.ref_kind && r.ref_id && !r.deleted_at).map((r) => ({ kind: r.ref_kind, id: r.ref_id }));
  const cards = refs.length ? cardsFor(projectId, refs) : new Map<string, TeamCard>();
  const blocked = new Set(all("SELECT blocked_id FROM blocks WHERE user_id=?", meId).map((r) => r.blocked_id as number));

  return rows.map((r) => {
    const gone = r.deleted_at ? (r.deleted_kind ?? "own") as TeamMsg["deleted"] : null;
    const q = r.reply_to && !gone ? quoted.get(r.reply_to) : undefined;
    return {
      id: r.id, mine: r.user_id === meId, kind: r.kind, created_at: r.created_at,
      text: r.kind === "system" ? lineText(r, r.actor_id ? shownName(r.actor_name, r.actor_deleted) : null, r.body == null ? scrubber() : undefined) : gone ? "" : r.text,
      from: r.user_id ? {
        id: r.user_id, name: r.deleted ? "Deleted user" : r.name ?? "Someone", picture: r.deleted ? null : r.picture ?? null,
        role: r.role || "Member", lead: r.user_id === r.lead_id, gone: r.mstatus !== "active",
      } : null,
      file: r.file_key && !gone ? { key: r.file_key, name: r.file_name, type: r.file_type, size: r.file_size, w: r.file_w, h: r.file_h, secs: r.file_secs ?? null } : null,
      names: gone || r.kind === "system" ? {} : Object.fromEntries(tokenIds(r.text).map((id) => [id, names.get(id) ?? "someone"])),
      reply: r.reply_to && !gone ? (q ? { id: q.id, from: q.user_id ? shownName(q.name, q.deleted) : "Connect", text: quoteText(q, names), gone: !!q.deleted_at } : { id: r.reply_to, from: "", text: "", gone: true }) : null,
      edited: !!r.edited_at && !gone, deleted: gone,
      reactions: gone ? [] : (reactions.get(r.id) ?? []).sort((a, b) => order(a) - order(b)),
      mentionsMe: !gone && mentionsMe.has(r.id),
      card: !gone && r.ref_kind && r.ref_id ? cards.get(`${r.ref_kind}:${r.ref_id}`) ?? null : null,
      blocked: !!r.user_id && blocked.has(r.user_id),
      cid: r.user_id === meId ? r.client_id ?? null : null,
      rev: r.rev ?? 0,
    };
  });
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
export const teamMessage = (projectId: number, meId: number, id: number): TeamMsg | null =>
  shape(all(`${SELECT} WHERE t.project_id=? AND t.id=?`, projectId, id), projectId, meId)[0] ?? null;

/* The newest change number in a project's chat, and the messages changed after `since` (edited, deleted, reacted
   to), in the order they changed. An open chat swaps in the ones it is showing. */
export const maxRev = (projectId: number): number => (get("SELECT COALESCE(MAX(rev),0) n FROM team_messages WHERE project_id=?", projectId)?.n ?? 0) as number;
export function teamChanges(projectId: number, meId: number, since: number, limit = 200): { messages: TeamMsg[]; rev: number; more: boolean } {
  const rows = all(`${SELECT} WHERE t.project_id=? AND t.rev>? ORDER BY t.rev LIMIT ?`, projectId, Math.max(0, since), limit + 1);
  const page = rows.slice(0, limit);
  return { messages: shape(page, projectId, meId), rev: page.length ? page[page.length - 1].rev : Math.max(0, since), more: rows.length > limit };
}
/* How far each person on the team has read: for "Seen by" under the newest messages. */
export const teamReads = (projectId: number): { id: number; last: number }[] => all(
  `SELECT r.user_id id, r.last_id last FROM team_reads r JOIN members m ON m.project_id=r.project_id AND m.user_id=r.user_id AND m.status='active' WHERE r.project_id=?`, projectId);
/* Where this person had read up to: the chat draws its "New messages" line after it. */
export const readUpTo = (projectId: number, userId: number): number =>
  (get("SELECT last_id FROM team_reads WHERE project_id=? AND user_id=?", projectId, userId)?.last_id ?? 0) as number;

/* ---------- writing ---------- */
const bump = (projectId: number, id: number) =>
  run("UPDATE team_messages SET rev=(SELECT COALESCE(MAX(rev),0)+1 FROM team_messages WHERE project_id=?) WHERE id=?", projectId, id);

export type NewFile = { kind: "image" | "video" | "voice" | "file"; key: string; name: string; type: string; size: number; w: number | null; h: number | null; secs: number | null };
/* Posts a message (text, or a file with an optional caption). `cid` is the browser's own id for it: sending the same
   one again (a retry after a lost answer) returns the message already saved instead of a second copy. A reply must
   quote a message of this project; a card must point at a task or note of this project. */
export function postMessage(projectId: number, meId: number, m: { text: string; replyTo?: unknown; cid?: unknown; ref?: { kind: unknown; id: unknown } | null; file?: NewFile }):
  { id: number; mentioned: number[]; existed: boolean } {
  const cid = typeof m.cid === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(m.cid) ? m.cid : null;
  return db.transaction(() => {
    if (cid) {
      const had = get("SELECT id FROM team_messages WHERE project_id=? AND user_id=? AND client_id=?", projectId, meId, cid);
      if (had) return { id: had.id as number, mentioned: [], existed: true };
    }
    const { text, mentioned } = cleanMentions(projectId, meId, String(m.text ?? "").trim().slice(0, 2000));
    const replyTo = Math.trunc(Number(m.replyTo)) || 0;
    const reply = replyTo ? get("SELECT id FROM team_messages WHERE id=? AND project_id=? AND kind<>'system'", replyTo, projectId)?.id ?? null : null;
    const ref = m.ref ? validRef(projectId, m.ref.kind, m.ref.id) : findRef(projectId, text);
    const f = m.file;
    const id = Number(run(
      `INSERT INTO team_messages (project_id, user_id, text, kind, file_key, file_name, file_type, file_size, file_w, file_h, file_secs, reply_to, client_id, ref_kind, ref_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      projectId, meId, text, f ? f.kind : "text", f?.key ?? null, f?.name ?? null, f?.type ?? null, f?.size ?? null, f?.w ?? null, f?.h ?? null, f?.secs ?? null,
      reply, cid, ref?.kind ?? null, ref?.id ?? null, now()).lastInsertRowid);
    for (const u of mentioned) run("INSERT OR IGNORE INTO team_mentions (message_id, project_id, user_id) VALUES (?,?,?)", id, projectId, u);
    return { id, mentioned, existed: false };
  })();
}

/* Changes the text of one's own message. Returns the people newly mentioned by the edit. */
export function editMessage(projectId: number, meId: number, id: number, text: unknown): { mentioned: number[] } | { error: string } {
  const m = get("SELECT * FROM team_messages WHERE id=? AND project_id=?", id, projectId);
  if (!m || m.kind === "system" || m.deleted_at) return { error: "That message can no longer be edited." };
  if (m.user_id !== meId) return { error: "You can only edit your own messages." };
  const body = String(text ?? "").trim().slice(0, 2000);
  if (!body && !m.file_key) return { error: "Write something, or delete the message instead." };
  const { text: clean, mentioned } = cleanMentions(projectId, meId, body);
  if (clean === m.text) return { mentioned: [] };
  const before = new Set(all("SELECT user_id FROM team_mentions WHERE message_id=?", id).map((r) => r.user_id as number));
  const ref = findRef(projectId, clean) ?? (m.ref_kind ? { kind: m.ref_kind, id: m.ref_id } : null);
  db.transaction(() => {
    run("UPDATE team_messages SET text=?, edited_at=?, ref_kind=?, ref_id=? WHERE id=?", clean, now(), ref?.kind ?? null, ref?.id ?? null, id);
    run("DELETE FROM team_mentions WHERE message_id=?", id);
    for (const u of mentioned) run("INSERT OR IGNORE INTO team_mentions (message_id, project_id, user_id) VALUES (?,?,?)", id, projectId, u);
    bump(projectId, id);
  })();
  return { mentioned: mentioned.filter((u) => !before.has(u)) };
}

/* Deletes a message: its words, file, reactions, mentions and pin go, and the chat shows a line saying who removed
   it: its sender ("own"), the project lead ("lead") or a college admin after a report ("admin"). A file someone
   reported is kept until the report is closed, so the admins can still see it. */
export function deleteMessage(projectId: number, byId: number, id: number, how: "own" | "lead" | "admin"): string | null {
  const m = get("SELECT * FROM team_messages WHERE id=? AND project_id=?", id, projectId);
  if (!m || m.kind === "system") return "That message cannot be deleted.";
  if (m.deleted_at) return null;
  if (how === "own" && m.user_id !== byId) return "You can only delete your own messages.";
  const kind = how === "lead" && m.user_id === byId ? "own" : how;
  db.transaction(() => {
    // file_size stays, so deleting a file does not give back the day's upload allowance.
    run(`UPDATE team_messages SET text='', file_key=NULL, file_name=NULL, file_type=NULL, file_w=NULL, file_h=NULL, file_secs=NULL, ref_kind=NULL, ref_id=NULL,
      deleted_at=?, deleted_by=?, deleted_kind=? WHERE id=?`, now(), byId, kind, id);
    run("DELETE FROM team_reactions WHERE message_id=?", id);
    run("DELETE FROM team_mentions WHERE message_id=?", id);
    run("DELETE FROM team_pins WHERE message_id=? AND project_id=?", id, projectId);
    bump(projectId, id);
  })();
  if (m.file_key && !get("SELECT 1 FROM reports WHERE file_key=? AND open=1", m.file_key)) removeFile(m.file_key);
  return null;
}

/* After a report closes: a reported file whose message was deleted meanwhile, and that no other open report needs,
   is removed for good. */
export function releaseReportedFile(key: string) {
  if (!get("SELECT 1 FROM team_messages WHERE file_key=?", key) && !get("SELECT 1 FROM reports WHERE file_key=? AND open=1", key)) removeFile(key);
}

/* Adds or takes back a reaction. */
export function react(projectId: number, meId: number, id: number, emoji: unknown, on: boolean): string | null {
  if (!(REACTIONS as readonly unknown[]).includes(emoji)) return "Pick one of the reactions.";
  const m = get("SELECT id, kind, deleted_at FROM team_messages WHERE id=? AND project_id=?", id, projectId);
  if (!m || m.kind === "system" || m.deleted_at) return "You cannot react to that message.";
  const had = !!get("SELECT 1 FROM team_reactions WHERE message_id=? AND user_id=? AND emoji=?", id, meId, emoji);
  if (had === on) return null;
  db.transaction(() => {
    if (on) run("INSERT INTO team_reactions (message_id, project_id, user_id, emoji, created_at) VALUES (?,?,?,?,?)", id, projectId, meId, emoji, now());
    else run("DELETE FROM team_reactions WHERE message_id=? AND user_id=? AND emoji=?", id, meId, emoji);
    bump(projectId, id);
  })();
  return null;
}

/* Messages whose words, file name or mentioned people match, newest first. Not system lines, deleted messages or
   messages from people the searcher blocked. A teammate's name finds the messages that mention them. */
export function searchChat(projectId: number, meId: number, q: unknown, limit = 30): SearchHit[] {
  const term = String(q ?? "").trim().slice(0, 100);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const people = all("SELECT DISTINCT u.id FROM members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? AND u.deleted=0 AND u.name LIKE ? ESCAPE '\\'", projectId, like)
    .map((r) => `%@[${r.id}]%`);
  const rows = all(`${SELECT} WHERE t.project_id=? AND t.kind<>'system' AND t.deleted_at IS NULL
      AND (t.user_id IS NULL OR t.user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?))
      AND (t.text LIKE ? ESCAPE '\\' OR t.file_name LIKE ? ESCAPE '\\'${people.map(() => " OR t.text LIKE ?").join("")})
      ORDER BY t.id DESC LIMIT ?`, projectId, meId, like, like, ...people, Math.min(50, limit));
  return shape(rows, projectId, meId).map((m) => ({
    id: m.id, from: m.from?.name ?? "Someone", at: m.created_at,
    text: (renderTokens(m.text, (id) => m.names[id]) || (m.file ? m.file.name : "")).slice(0, 200),
  }));
}

/* Only the reported message, as it is now, for the college admins: who sent it (an id), when, its words (mentions
   as ids) and its file. Nothing else from the chat. */
export function reportSnapshot(projectId: number, id: number): { snapshot: string; fileKey: string | null; author: number } | null {
  const m = get("SELECT * FROM team_messages WHERE id=? AND project_id=? AND kind<>'system' AND deleted_at IS NULL", id, projectId);
  if (!m || !m.user_id) return null;
  return {
    author: m.user_id, fileKey: m.file_key ?? null,
    snapshot: JSON.stringify({ project: projectId, message: m.id, author: m.user_id, at: m.created_at, kind: m.kind, text: m.text, edited: !!m.edited_at,
      file: m.file_key ? { key: m.file_key, name: m.file_name, type: m.file_type } : null }),
  };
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

/* Messages this person has not seen yet: from teammates (not themselves, not people they blocked), not deleted. */
export function unreadTeam(projectId: number, userId: number): number {
  const seen = readUpTo(projectId, userId);
  return (get(`SELECT COUNT(*) n FROM team_messages WHERE project_id=? AND id>? AND ${UNREAD_WHERE}`, projectId, seen, userId, userId)?.n ?? 0) as number;
}

/* The team, lead first, with their roles: the chat's header. */
export const teamOf = (projectId: number): Row[] => all(
  `SELECT u.id, u.name, u.picture, m.role, (u.id=p.lead_id) lead FROM members m JOIN users u ON u.id=m.user_id JOIN projects p ON p.id=m.project_id
   WHERE m.project_id=? AND m.status='active' ORDER BY lead DESC, m.rowid`, projectId);

/* Account deletion: everything the person wrote in team chats goes, files included, with the reactions, mentions and
   pins on it, their own reactions and settings, and the words of any report about their messages. */
export function forgetTeamChat(userId: number) {
  for (const f of all("SELECT file_key FROM team_messages WHERE user_id=? AND file_key IS NOT NULL", userId)) removeFile(f.file_key);
  const theirs = "SELECT id FROM team_messages WHERE user_id=?";
  run(`DELETE FROM team_reactions WHERE user_id=? OR message_id IN (${theirs})`, userId, userId);
  run(`DELETE FROM team_mentions WHERE user_id=? OR message_id IN (${theirs})`, userId, userId);
  run(`DELETE FROM team_pins WHERE message_id IN (${theirs})`, userId);
  run(`UPDATE reports SET snapshot=NULL, file_key=NULL WHERE kind='team_message' AND target_id IN (${theirs})`, userId);
  run("DELETE FROM team_messages WHERE user_id=?", userId);
  run("DELETE FROM team_reads WHERE user_id=?", userId);
  run("DELETE FROM team_prefs WHERE user_id=?", userId);
}
