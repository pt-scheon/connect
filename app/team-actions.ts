"use server";

import { run, now, type Row } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { allow } from "@/lib/notify";
import { push } from "@/lib/push";
import { markTeamRead, teamAccess, teamMessages, teamPage, teamRecipients, type TeamMsg } from "@/lib/teamchat";
import { publishTeam } from "@/lib/realtime";
import { alertable } from "@/lib/hub";
import {
  callStatus, noteCreate, noteGet, noteImportant, noteList, noteSave, noteTrash, pins, setPin, taskAdd, taskDelete, taskEdit, taskList, taskRestore, taskTrash, trashList,
  TASK_EDITS, type Note, type NoteHead, type Pin, type Task, type TrashedTask,
} from "@/lib/teamspace";
export type { TeamMsg } from "@/lib/teamchat";
export type { Note, NoteHead, Pin, Task, TrashedTask } from "@/lib/teamspace";

/* Everything in a project's team space: only the project's current team, at the same college (lib/teamchat.ts teamAccess). */
async function teammate(projectId: number): Promise<{ me: Row; p: Row } | null> {
  return teamAccess(await currentUser(), projectId);
}
const NO = { error: "Only the team can use this." };
const n = (v: unknown) => Math.trunc(Number(v)) || 0;

/* Lets the rest of the team know, on devices where they turned alerts on and Connect is not open. */
function tellTeam(p: Row, me: Row, text: string, url: string, urgent = false, mentioned: number[] = []) {
  // Only teammates whose alerts for this chat are on (lib/hub.ts alertable): muted chats stay quiet.
  for (const id of alertable(p.id, teamRecipients(p.id, me.id), mentioned))
    void push(id, { type: "team", project: p.id, title: p.name, text: text.length > 140 ? text.slice(0, 137) + "..." : text, url }, { ttl: urgent ? 120 : 3600, urgent });
}

/* ---------- chat ---------- */
/* The messages right after `after` (a page at most, with `more` when another follows), plus the pinned ones, and marks
   the chat read up to the last one sent back. With `after` 0: the newest page, and `older` when there is history before it.
   The chat calls this every few seconds and keeps asking while `more` is set, so a tab that fell behind skips nothing. */
export async function loadTeamChat(projectId: number, after: number): Promise<{ messages: TeamMsg[]; more: boolean; older: boolean; pins: Pin[] } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const from = Math.max(0, n(after));
  const page = from ? teamPage(t.p.id, t.me.id, { after: from, limit: 200 }) : teamPage(t.p.id, t.me.id, { limit: 100 });
  const last = page.messages.at(-1)?.id;
  if (!from) markTeamRead(t.p.id, t.me.id);
  else if (last) markTeamRead(t.p.id, t.me.id, last);
  return { ...page, pins: pins(t.p.id) };
}

/* Earlier history: the page just before `before`. */
export async function loadOlderTeamChat(projectId: number, before: number): Promise<{ messages: TeamMsg[]; older: boolean } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  if (!allow(`team-older:${t.me.id}`, 120, 60)) return { error: "Slow down a little." };
  const page = teamPage(t.p.id, t.me.id, { before: Math.max(1, n(before)), limit: 100 });
  return { messages: page.messages, older: page.older };
}

export async function sendTeamMessage(projectId: number, text: string): Promise<{ message: TeamMsg } | { error: string }> {
  const t = await teammate(projectId);
  if (!t) return NO;
  const body = String(text ?? "").trim().slice(0, 2000);
  if (!body) return { error: "Write something first." };
  if (!allow(`team:${t.me.id}`, 40, 60)) return { error: "You are sending a lot. Wait a minute." };
  const id = Number(run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,?,?,?)", t.p.id, t.me.id, body, now()).lastInsertRowid);
  markTeamRead(t.p.id, t.me.id);
  publishTeam(t.p.id);
  tellTeam(t.p, t.me, `${t.me.name}: ${body}`, `/projects/${t.p.id}/chat`);
  return { message: teamMessages(t.p.id, t.me.id, id - 1, 1)[0] };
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
