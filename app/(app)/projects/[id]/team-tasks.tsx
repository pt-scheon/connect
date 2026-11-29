"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addTask, editTask, removeTask, restoreTask, shareToTeamChat, teamTaskTrash, teamTasks, type Task, type TrashedTask } from "@/app/team-actions";
import { Face, RoleTag, type Mate } from "./team-ui";
import { usePull } from "@/app/live";

/* The team's task board, like a Notion board: To do, Doing, Done. Drag cards between columns (or within one to
   reorder); on a phone, open a card to change its status. Each card can have someone from the team on it and a due date. */
const COLUMNS: [id: Task["status"], label: string][] = [["todo", "To do"], ["doing", "Doing"], ["done", "Done"]];
const dueText = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
type Patch = Parameters<typeof editTask>[2];
const STATUS_LABEL: Record<string, string> = Object.fromEntries(COLUMNS);
/* What a teammate's newer version says about the fields you tried to change, in words. */
function theirSide(t: Task, patch: Patch, team: Mate[]): string {
  const bits: string[] = [];
  if (patch.title !== undefined) bits.push(`the name is now “${t.title}”`);
  if (patch.status !== undefined || patch.before !== undefined) bits.push(`it is in ${STATUS_LABEL[t.status] ?? t.status}`);
  if (patch.assignee !== undefined) bits.push(t.assignee ? `${team.find((u) => u.id === t.assignee!.id)?.name.split(" ")[0] ?? t.assignee.name} is on it` : "nobody is on it");
  if (patch.due !== undefined) bits.push(t.due ? `it is due ${dueText(t.due)}` : "it has no due date");
  return bits.join(", ");
}

export function TeamTasks({ project, me, team, initial, today, openTask = 0 }: { project: number; me: number; team: Mate[]; initial: Task[]; today: string; openTask?: number }) {
  const [tasks, setTasks] = useState<Task[]>(initial);
  const [filter, setFilter] = useState<"all" | "mine" | "open">("all");
  const [adding, setAdding] = useState<Task["status"] | null>(null);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState<Task | null>(() => (openTask ? initial.find((t) => t.id === openTask) ?? null : null));
  const router = useRouter();
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<{ col: Task["status"]; before: number | null } | null>(null);
  const [err, setErr] = useState("");
  const [conflict, setConflict] = useState<{ id: number; patch: Patch; theirs: Task } | null>(null);
  const [undo, setUndo] = useState<{ id: number; title: string } | null>(null);
  const [trash, setTrash] = useState<TrashedTask[] | null>(null);
  const [, start] = useTransition();
  const busy = useRef(false);

  // Teammates' changes show up as soon as the tab's live stream says the board changed (and every 30 seconds
  // besides), except while you are dragging or editing; then they show when you finish.
  const pending = useRef(false);
  const pullNow = usePull(["tasks"], async () => {
    if (busy.current || drag || open) { pending.current = true; return; }
    pending.current = false;
    const r = await teamTasks(project);
    if (!("error" in r)) setTasks(r.tasks);
  });
  useEffect(() => { if (pending.current && !drag && !open) pullNow(); }, [drag, open, pullNow]);

  const apply = (r: { tasks: Task[] } | { error: string }) => { if ("error" in r) setErr(r.error); else { setErr(""); setTasks(r.tasks); } };
  const add = (col: Task["status"]) => {
    const title = draft.trim();
    if (!title) { setAdding(null); return; }
    setDraft("");
    start(async () => { busy.current = true; apply(await addTask(project, title, col)); busy.current = false; });
  };
  /* `base` is the version this screen showed. If a teammate changed the same thing since, nothing is saved and both
     versions are shown, so nobody's change disappears without them knowing. */
  const edit = (id: number, patch: Patch, base?: number) => start(async () => {
    busy.current = true;
    const r = await editTask(project, id, patch, base);
    if ("conflict" in r) {
      setTasks(r.tasks);
      setConflict({ id, patch, theirs: r.conflict });
      if (open?.id === id) setOpen(r.conflict);
    } else {
      apply(r);
      if (!("error" in r)) { setConflict((c) => (c?.id === id ? null : c)); if (open?.id === id) setOpen(r.tasks.find((t) => t.id === id) ?? null); }
    }
    busy.current = false;
  });
  const del = (t: Task) => {
    setOpen(null);
    start(async () => {
      const r = await removeTask(project, t.id);
      apply(r);
      if (!("error" in r) && r.deleted) setUndo({ id: t.id, title: t.title });
    });
  };
  const restore = (id: number) => start(async () => {
    const r = await restoreTask(project, id);
    apply(r);
    setUndo(null);
    if (trash) { const x = await teamTaskTrash(project); if (!("error" in x)) setTrash(x.trash); }
  });
  const showTrash = () => start(async () => {
    if (trash) { setTrash(null); return; }
    const x = await teamTaskTrash(project);
    if ("error" in x) setErr(x.error); else setTrash(x.trash);
  });
  // The Undo offer stays for ten seconds.
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 10_000); return () => clearTimeout(t); }, [undo]);
  const drop = () => {
    if (drag && over) {
      // Show the move at once; the server's order follows.
      const base = tasks.find((t) => t.id === drag)?.version;
      setTasks((ts) => ts.map((t) => (t.id === drag ? { ...t, status: over.col } : t)));
      edit(drag, { status: over.col, before: over.before }, base);
    }
    setDrag(null); setOver(null);
  };

  const shown = tasks.filter((t) => filter === "all" || (filter === "mine" ? t.assignee?.id === me : !t.assignee));
  const mineOpen = tasks.filter((t) => t.assignee?.id === me && t.status !== "done").length;
  return (
    <div className="board-wrap">
      <div className="board-bar">
        <div className="filters" role="group" aria-label="Show">
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All <span className="mono">{tasks.length}</span></button>
          <button type="button" aria-pressed={filter === "mine"} onClick={() => setFilter("mine")}>Mine <span className="mono">{mineOpen}</span></button>
          <button type="button" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>Unassigned</button>
        </div>
        {err && <span className="small neg" role="alert">{err}</span>}
        <button type="button" className="linkbtn small board-trash" onClick={showTrash} aria-expanded={!!trash}>{trash ? "Close the trash" : "Trash"}</button>
      </div>
      <div role="status" aria-live="polite" className="board-notes">
        {undo && (
          <span className="board-note">Deleted “{undo.title}”. It stays in the trash for 30 days. <button type="button" className="linkbtn small" onClick={() => restore(undo.id)}>Undo</button></span>
        )}
        {conflict && (
          <span className="board-note warn">
            A teammate changed this task just now: {theirSide(conflict.theirs, conflict.patch, team)}. Your change was not saved.{" "}
            <button type="button" className="linkbtn small" onClick={() => { const c = conflict; setConflict(null); edit(c.id, c.patch, c.theirs.version); }}>Use mine</button>{" · "}
            <button type="button" className="linkbtn small" onClick={() => setConflict(null)}>Keep theirs</button>
          </span>
        )}
      </div>
      {trash && (
        <section className="board-trash-list" aria-label="Trash">
          {trash.length === 0 ? <span className="small muted">The trash is empty. Deleted tasks stay here for 30 days.</span>
            : trash.map((t) => (
              <span key={t.id} className="row between nowrap">
                <span className="ellipsis">{t.title} <span className="small muted">· deleted by {t.deleted_by.split(" ")[0]}</span></span>
                <button type="button" className="btn sm ghost" onClick={() => restore(t.id)}>Restore</button>
              </span>
            ))}
        </section>
      )}
      <div className="board">
        {COLUMNS.map(([col, label]) => {
          const cards = shown.filter((t) => t.status === col);
          return (
            <section key={col} className={`board-col col-${col} ${over?.col === col ? "over" : ""}`} aria-label={label}
              onDragOver={(e) => { if (drag == null) return; e.preventDefault(); if (!over || over.col !== col) setOver({ col, before: null }); }}
              onDrop={(e) => { e.preventDefault(); drop(); }}>
              <header className="board-head"><span className={`board-dot ${col}`} aria-hidden="true" /><b>{label}</b><span className="small muted">{cards.length}</span></header>
              {cards.map((t) => {
                const overdue = t.due && t.status !== "done" && t.due < today;
                return (
                  <article key={t.id} className={`task ${drag === t.id ? "dragging" : ""} ${over?.before === t.id ? "drop-before" : ""}`} draggable
                    onDragStart={(e) => { setDrag(t.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(t.id)); }}
                    onDragEnd={() => { setDrag(null); setOver(null); }}
                    onDragOver={(e) => { if (drag == null || drag === t.id) return; e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); const i = cards.findIndex((c) => c.id === t.id); setOver({ col, before: e.clientY < r.top + r.height / 2 ? t.id : cards[i + 1]?.id ?? null }); }}>
                    <button type="button" className="task-open" onClick={() => setOpen(t)} aria-label={`Open task: ${t.title}`}>
                      <span className={`task-title ${t.status === "done" ? "done" : ""}`}>{t.status === "done" && "✓ "}{t.title}</span>
                      <span className="task-meta">
                        {t.assignee ? <span className="task-who"><Face u={t.assignee} size={20} /><span>{t.assignee.name.split(" ")[0]}</span><RoleTag role={t.assignee.gone ? "Former member" : t.assignee.role} /></span>
                          : <span className="small muted">Unassigned</span>}
                        {t.due && <span className={`task-due ${overdue ? "late" : ""}`}>{overdue ? "Overdue · " : ""}{dueText(t.due)}</span>}
                      </span>
                    </button>
                  </article>
                );
              })}
              {adding === col ? (
                <form className="task-new" onSubmit={(e) => { e.preventDefault(); add(col); }}>
                  <input autoFocus type="text" value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} onBlur={() => add(col)}
                    onKeyDown={(e) => { if (e.key === "Escape") { setDraft(""); setAdding(null); } }} placeholder="Task name, then Enter" aria-label={`New task in ${label}`} />
                </form>
              ) : (
                <button type="button" className="task-add" onClick={() => { setAdding(col); setDraft(""); }}>+ New</button>
              )}
            </section>
          );
        })}
      </div>

      {open && (
        <div className="task-sheet-wrap" role="dialog" aria-modal="true" aria-label="Task" onClick={() => setOpen(null)} onKeyDown={(e) => e.key === "Escape" && setOpen(null)}>
          <div className="task-sheet card stack" onClick={(e) => e.stopPropagation()}>
            {conflict?.id === open.id && (
              <div className="board-note warn" role="alert">
                A teammate changed this task just now: {theirSide(conflict.theirs, conflict.patch, team)}. Your change was not saved.{" "}
                <button type="button" className="linkbtn small" onClick={() => { const c = conflict; setConflict(null); edit(c.id, c.patch, c.theirs.version); }}>Use mine</button>{" · "}
                <button type="button" className="linkbtn small" onClick={() => setConflict(null)}>Keep theirs</button>
              </div>
            )}
            <textarea key={`${open.id}:${open.version}`} className="task-sheet-title" defaultValue={open.title} maxLength={200} rows={2} aria-label="Task name" autoFocus
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== open.title) edit(open.id, { title: v }, open.version); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} />
            <label className="field"><span>Status</span>
              <select value={open.status} onChange={(e) => edit(open.id, { status: e.target.value }, open.version)}>{COLUMNS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>
            </label>
            <label className="field"><span>Who is on it</span>
              <select value={open.assignee?.id ?? ""} onChange={(e) => edit(open.id, { assignee: e.target.value ? Number(e.target.value) : null }, open.version)}>
                <option value="">Nobody yet</option>
                {team.map((u) => <option key={u.id} value={u.id}>{u.name}{u.lead ? " · Lead" : ""} · {u.role}</option>)}
              </select>
            </label>
            <label className="field"><span>Due</span>
              <span className="row nowrap">
                <input type="date" value={open.due ?? ""} onChange={(e) => edit(open.id, { due: e.target.value || null }, open.version)} />
                {open.due && <button type="button" className="linkbtn small" onClick={() => edit(open.id, { due: null }, open.version)}>Clear</button>}
              </span>
            </label>
            <div className="row between">
              <button type="button" className="btn danger sm" onClick={() => del(open)}>Delete task</button>
              <span className="row nowrap">
                <button type="button" className="btn ghost sm" title="Post this task in the team chat, as a card that shows its current state"
                  onClick={async () => { try { const r = await shareToTeamChat(project, "task", open.id); if ("error" in r) setErr(r.error); else router.push(`/projects/${project}/chat?m=${r.message.id}`); } catch { setErr("Could not share it. Check your connection."); } }}>Discuss in chat</button>
                <button type="button" className="btn sm" onClick={() => setOpen(null)}>Done</button>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
