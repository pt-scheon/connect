"use server";

import { all, get, run, now, type Row } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { allow, notify } from "@/lib/notify";
import { push } from "@/lib/push";
import {
  cardsFor, deleteMessage, editMessage, markTeamRead, maxRev, plainText, postMessage, react, reportSnapshot, searchChat, teamAccess, teamChanges,
  teamMessage, teamPage, teamReads, teamRecipients, validRef, type Ref, type SearchHit, type TeamCard, type TeamMsg,
} from "@/lib/teamchat";
import { publishTeam } from "@/lib/realtime";
import { alertable } from "@/lib/hub";
import {
  callStatus, incomingCalls, noteCreate, noteGet, noteImportant, noteList, noteSave, noteTrash, pins, setPin, taskAdd, taskDelete, taskEdit, taskList, taskRestore, taskTrash, trashList,
  TASK_EDITS, type IncomingTeamCall, type Note, type NoteHead, type Pin, type Task, type TrashedTask,
} from "@/lib/teamspace";
export type { SearchHit, TeamCard, TeamMsg } from "@/lib/teamchat";
export type { IncomingTeamCall, Note, NoteHead, Pin, Task, TrashedTask } from "@/lib/teamspace";

/* Everything in a project's team space: only the project's current team, at the same college (lib/teamchat.ts teamAccess). */
async function teammate(projectId: number): Promise<{ me: Row; p: Row } | null> {
  return teamAccess(await currentUser(), projectId);
}
const NO = { error: "Only the team can use this." };
const n = (v: unknown) => Math.trunc(Number(v)) || 0;

/* Lets the rest of the team know, on devices where they turned alerts on and Connect is not open. */
function tellTeam(p: Row, me: Row, text: string, url: string, urgent = false, mentioned: number[] = []) {
  // Only teammates whose alerts for this chat are on (lib/hub.ts alertable): muted chats stay quiet, and nobody is
  // alerted about someone they blocked.
  for (const id of alertable(p.id, teamRecipients(p.id, me.id), mentioned, me.id))
    void push(id, { type: "team", project: p.id, title: p.name, text: text.length > 140 ? text.slice(0, 137) + "..." : text, url }, { ttl: urgent ? 120 : 3600, urgent });
}

/* ---------- chat ---------- */
type ChatPage = { messages: TeamMsg[]; more: boolean; older: boolean; pins: Pin[]; changed: TeamMsg[]; rev: number; changesMore: boolean; reads: { id: number; last: number }[] };
/* The messages right after `after` (a page at most, with `more` when another follows), plus the pinned ones, and marks
   the chat read up to the last one sent back. With `after` 0: the newest page, and `older` when there is history before it.
   `rev` is the last change the screen has: messages edited, deleted or reacted to since come back in `changed`
   (`changesMore` when there are more). `reads` says how far each teammate has read, for "Seen by".
   The chat calls this when the live stream says something changed and keeps asking while `more` or `changesMore`
   is set, so a tab that fell behind skips nothing. */
export async function loadTeamChat(projectId: number, after: number, rev = -1): Promise<ChatPage | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const from = Math.max(0, n(after));
  const page = from ? teamPage(t.p.id, t.me.id, { after: from, limit: 200 }) : teamPage(t.p.id, t.me.id, { limit: 100 });
  const last = page.messages.at(-1)?.id;
  if (!from) markTeamRead(t.p.id, t.me.id);
  else if (last) markTeamRead(t.p.id, t.me.id, last);
  const since = Math.trunc(Number(rev));
  const ch = Number.isFinite(since) && since >= 0 ? teamChanges(t.p.id, t.me.id, since) : { messages: [], rev: maxRev(t.p.id), more: false };
  return { ...page, pins: pins(t.p.id), changed: ch.messages, rev: ch.rev, changesMore: ch.more, reads: teamReads(t.p.id) };
}

/* Earlier history: the page just before `before`. */
export async function loadOlderTeamChat(projectId: number, before: number): Promise<{ messages: TeamMsg[]; older: boolean } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`team-older:${t.me.id}`, 120, 60)) return { error: "Slow down a little." };
  const page = teamPage(t.p.id, t.me.id, { before: Math.max(1, n(before)), limit: 100 });
  return { messages: page.messages, older: page.older };
}

/* Sends a message. `replyTo` quotes one of the chat's messages; `cid` is the browser's own id for this message, so a
   retry after a lost answer gets the same message back instead of sending it twice. */
export async function sendTeamMessage(projectId: number, text: string, o: { replyTo?: number; cid?: string } = {}): Promise<{ message: TeamMsg } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const body = String(text ?? "").trim().slice(0, 2000);
  if (!body) return { error: "Write something first." };
  if (!allow(`team:${t.me.id}`, 40, 60)) return { error: "You are sending a lot. Wait a minute." };
  const r = postMessage(t.p.id, t.me.id, { text: body, replyTo: o?.replyTo, cid: o?.cid });
  if (!r.existed) {
    markTeamRead(t.p.id, t.me.id, r.id);
    publishTeam(t.p.id);
    tellTeam(t.p, t.me, `${t.me.name}: ${plainText(get("SELECT text FROM team_messages WHERE id=?", r.id)?.text ?? body)}`, `/messages/p/${t.p.id}?m=${r.id}`, false, r.mentioned);
  }
  return { message: teamMessage(t.p.id, t.me.id, r.id)! };
}

/* Edits one's own message; it shows "edited". People newly mentioned are alerted like for a new message. */
export async function editTeamMessage(projectId: number, id: number, text: string): Promise<{ message: TeamMsg } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`team-edit:${t.me.id}`, 60, 600)) return { error: "You are editing a lot. Wait a few minutes." };
  const r = editMessage(t.p.id, t.me.id, n(id), text);
  if ("error" in r) return r;
  publishTeam(t.p.id);
  if (r.mentioned.length) tellTeam(t.p, t.me, `${t.me.name}: ${plainText(get("SELECT text FROM team_messages WHERE id=?", n(id))?.text ?? "")}`, `/messages/p/${t.p.id}?m=${n(id)}`, false, r.mentioned);
  return { message: teamMessage(t.p.id, t.me.id, n(id))! };
}

/* Deletes a message: one's own, or, for the project lead, anyone's. Either way the chat shows that it was deleted,
   and by whom kind (the sender or the lead). */
export async function deleteTeamMessage(projectId: number, id: number): Promise<{ message: TeamMsg } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`team-edit:${t.me.id}`, 60, 600)) return { error: "You are changing a lot. Wait a few minutes." };
  const m = get("SELECT user_id FROM team_messages WHERE id=? AND project_id=?", n(id), t.p.id);
  if (!m) return { error: "That message is not in this chat." };
  const how = m.user_id === t.me.id ? "own" : t.p.lead_id === t.me.id ? "lead" : null;
  if (!how) return { error: "Only the sender or the project lead can delete this." };
  const why = deleteMessage(t.p.id, t.me.id, n(id), how);
  if (why) return { error: why };
  publishTeam(t.p.id);
  return { message: teamMessage(t.p.id, t.me.id, n(id))! };
}

export async function reactTeamMessage(projectId: number, id: number, emoji: string, on: boolean): Promise<{ message: TeamMsg } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`react:${t.me.id}`, 120, 60)) return { error: "Slow down a little." };
  const why = react(t.p.id, t.me.id, n(id), emoji, !!on);
  if (why) return { error: why };
  publishTeam(t.p.id);
  return { message: teamMessage(t.p.id, t.me.id, n(id))! };
}

export async function searchTeamChat(projectId: number, q: string): Promise<{ hits: SearchHit[] } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`team-search:${t.me.id}`, 60, 60)) return { error: "Slow down a little." };
  return { hits: searchChat(t.p.id, t.me.id, q) };
}

/* "Someone is typing": passed straight to the teammates' open chats over the live stream, never stored. */
export async function teamTyping(projectId: number): Promise<{ ok: boolean } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (allow(`typing:${t.me.id}`, 30, 60)) publishTeam(t.p.id, [], { type: "typing", project: t.p.id, user: t.me.id, name: String(t.me.name) });
  return { ok: true };
}

/* Shares one of the project's tasks or notes in its chat, as a card that shows its current state. */
export async function shareToTeamChat(projectId: number, kind: string, id: number, text = ""): Promise<{ message: TeamMsg } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`team:${t.me.id}`, 40, 60)) return { error: "You are sending a lot. Wait a minute." };
  const ref = validRef(t.p.id, kind, id);
  if (!ref) return { error: "That is not one of this project's tasks or pages." };
  const r = postMessage(t.p.id, t.me.id, { text: String(text ?? "").slice(0, 2000), ref });
  markTeamRead(t.p.id, t.me.id, r.id);
  publishTeam(t.p.id);
  const card = cardsFor(t.p.id, [ref]).get(`${ref.kind}:${ref.id}`);
  tellTeam(t.p, t.me, `${t.me.name} shared ${ref.kind === "task" ? "a task" : "a page"}: ${card?.title ?? ""}`, `/messages/p/${t.p.id}?m=${r.id}`, false, r.mentioned);
  return { message: teamMessage(t.p.id, t.me.id, r.id)! };
}

/* The current state of tasks and notes shown as cards in the chat, so a card changes when its task does. */
export async function teamCards(projectId: number, refs: Ref[]): Promise<{ cards: Record<string, TeamCard> } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const list = (Array.isArray(refs) ? refs : []).slice(0, 200).map((r) => validRef(t.p.id, r?.kind, r?.id) ?? { kind: r?.kind === "note" ? "note" as const : "task" as const, id: n(r?.id) });
  return { cards: Object.fromEntries(cardsFor(t.p.id, list)) };
}

/* Reports one message to the college's admins. They see that message only (as it was when reported) and who
   reported it; nothing else from the chat. */
export async function reportTeamMessage(projectId: number, id: number, reasonKind: string, note: string): Promise<{ ok: true } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const why = ["abuse", "spam", "other"].includes(reasonKind) ? reasonKind : "other";
  const reason = String(note ?? "").trim().slice(0, 300) || ({ abuse: "Abusive or harassing.", spam: "Spam or fake.", other: "Something else is wrong." } as Record<string, string>)[why];
  const snap = reportSnapshot(t.p.id, n(id));
  if (!snap) return { error: "That message cannot be reported." };
  if (snap.author === t.me.id) return { error: "That is your own message. You can delete it instead." };
  if (get("SELECT 1 FROM reports WHERE kind='team_message' AND target_id=? AND by_id=? AND open=1", n(id), t.me.id)) return { error: "You already reported this message." };
  if (!allow(`report:${t.me.id}`, 5, 3600)) return { error: "You have sent several reports. Give the admins time to look." };
  const college = get("SELECT college_id FROM projects WHERE id=?", t.p.id)?.college_id;
  run("INSERT INTO reports (by_id, kind, target_id, reason, reason_kind, created_at, college_id, snapshot, file_key) VALUES (?,?,?,?,?,?,?,?,?)",
    t.me.id, "team_message", n(id), reason, why, now(), college, snap.snapshot, snap.fileKey);
  for (const a of all("SELECT id FROM users WHERE admin=1 AND college_id=? AND id<>?", college, t.me.id)) notify(a.id, "New report on a team chat message", "/admin");
  return { ok: true };
}

export async function pinTeamMessage(projectId: number, messageId: number, on: boolean): Promise<{ pins: Pin[] } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`pin:${t.me.id}`, 30, 600)) return { error: "Slow down a little." };
  const why = setPin(t.p.id, n(messageId), t.me, !!on);
  return why ? { error: why } : { pins: pins(t.p.id) };
}

/* ---------- notes ---------- */
export async function teamNotes(projectId: number): Promise<{ notes: NoteHead[]; trash: NoteHead[] } | { error: string }> {
  const t = await teammate(projectId);
  return t ? { notes: noteList(t.p.id), trash: trashList(t.p.id) } : NO;
}
export async function openNote(projectId: number, id: number): Promise<{ note: Note } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const note = noteGet(t.p.id, n(id));
  return note && !note.deleted_at ? { note } : { error: "That page was deleted." };
}
export async function newNote(projectId: number, template: string): Promise<{ id: number } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`note-new:${t.me.id}`, 30, 600)) return { error: "You have made a lot of pages. Wait a few minutes." };
  const r = noteCreate(t.p.id, t.me.id, String(template));
  return typeof r === "number" ? { id: r } : r;
}
export async function saveNote(projectId: number, id: number, data: { title?: string; icon?: string; blocks?: unknown }, base: number, force = false):
  Promise<{ version: number } | { conflict: Note } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`note-save:${t.me.id}`, 240, 60)) return { error: "Saving too often. Wait a moment." };
  if (JSON.stringify(data ?? {}).length > 400_000) return { error: "That page is too long. Split it into two." };
  return noteSave(t.p.id, n(id), t.me.id, data ?? {}, n(base), !!force);
}
export async function markNoteImportant(projectId: number, id: number, on: boolean): Promise<{ ok: boolean } | { error: string }> {
  const t = await teammate(projectId);
  return t ? { ok: noteImportant(t.p.id, n(id), !!on) } : NO;
}
export async function trashNote(projectId: number, id: number, on: boolean): Promise<{ ok: boolean } | { error: string }> {
  const t = await teammate(projectId);
  return t ? { ok: noteTrash(t.p.id, n(id), !!on) } : NO;
}

/* ---------- tasks ---------- */
export async function teamTasks(projectId: number): Promise<{ tasks: Task[] } | { error: string }> {
  const t = await teammate(projectId);
  return t ? { tasks: taskList(t.p.id) } : NO;
}
export async function addTask(projectId: number, title: string, status: string): Promise<{ tasks: Task[] } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`task:${t.me.id}`, 60, 600)) return { error: "Slow down a little." };
  const r = taskAdd(t.p.id, t.me.id, title, status);
  if (typeof r === "number") publishTeam(t.p.id);
  return typeof r === "number" ? { tasks: taskList(t.p.id) } : r;
}
/* `base` is the task's version on the person's screen. If a teammate changed the same thing since, nothing is saved
   and `conflict` holds the task as it is now, so the screen can show both and let them choose. */
export async function editTask(projectId: number, id: number, patch: { title?: string; status?: string; assignee?: number | null; due?: string | null; before?: number | null }, base?: number):
  Promise<{ tasks: Task[] } | { error: string } | { conflict: Task; tasks: Task[] }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const r = taskEdit(t.p.id, n(id), t.me.id, patch ?? {}, base == null ? undefined : n(base));
  if ("error" in r) return r;
  if ("task" in r) publishTeam(t.p.id);
  return "conflict" in r ? { conflict: r.conflict, tasks: taskList(t.p.id) } : { tasks: taskList(t.p.id) };
}
/* Deleting moves a task to the trash for 30 days; `deleted` lets the screen offer Undo. */
export async function removeTask(projectId: number, id: number): Promise<{ tasks: Task[]; deleted: number | null } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`task-edit:${t.me.id}`, TASK_EDITS.max, TASK_EDITS.seconds)) return { error: "You are changing tasks very fast. Wait a minute." };
  const ok = taskDelete(t.p.id, n(id), t.me.id);
  if (ok) publishTeam(t.p.id);
  return { tasks: taskList(t.p.id), deleted: ok ? n(id) : null };
}
export async function restoreTask(projectId: number, id: number): Promise<{ tasks: Task[] } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`task-edit:${t.me.id}`, TASK_EDITS.max, TASK_EDITS.seconds)) return { error: "You are changing tasks very fast. Wait a minute." };
  if (!taskRestore(t.p.id, n(id), t.me.id)) return { error: "That task is no longer in the trash." };
  publishTeam(t.p.id);
  return { tasks: taskList(t.p.id) };
}
export async function teamTaskTrash(projectId: number): Promise<{ trash: TrashedTask[] } | { error: string }> {
  const t = await teammate(projectId);
  return t ? { trash: taskTrash(t.p.id) } : NO;
}

/* ---------- calls ---------- */
/* Whether a team call is on, and who is in it: for the "Join" bar. */
export async function teamCallStatus(projectId: number): Promise<{ call: ReturnType<typeof callStatus> } | { error: string }> {
  const t = await teammate(projectId);
  return t ? { call: callStatus(t.p.id) } : NO;
}

/* ---------- incoming team calls ---------- */
/* Team calls this person could join now, for the popup on every page (app/calls/team-alert.tsx; lib/teamspace.ts). */
export async function incomingTeamCalls(): Promise<{ calls: IncomingTeamCall[] } | { error: string }> {
  const me = await currentUser();
  return me?.onboarded ? { calls: incomingCalls(me) } : { error: "Sign in first." };
}
