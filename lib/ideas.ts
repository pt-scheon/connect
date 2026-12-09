import { all, get, run, now, type Row } from "./db";
import { canon, label, parseSkills } from "./skills";
import { notify } from "./notify";
import { NAME } from "./identity";

/* Ideas: a problem someone at the college wants solved, posted before anyone has a team for it. Others add their vote
   ("I want this"), and anyone can start a project from it, which links the two. Everything stays inside the college,
   and a private project started from an idea stays private: only its own team sees the link until it goes public. */
export const IDEA = { titleMin: 6, titleMax: 80, aboutMax: 600, perDay: 5, skills: 5 };
export type IdeaSort = "top" | "new" | "open";
export type Idea = {
  id: number; title: string; about: string; skills: { key: string; label: string }[];
  author: { id: number; name: string; picture: string | null }; votes: number; voted: boolean; mine: boolean;
  project: { id: number; name: string; status: string } | null; at: number;
};

/* One line of plain text: no control characters, single spaces. Paragraphs keep at most one blank line between them. */
export const oneLine = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
export const paragraphs = (s: unknown, max: number) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
  .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
/* A LIKE pattern that matches the words as typed, with % and _ taken literally. */
export const likeWord = (w: string) => `%${w.replace(/[\\%_]/g, (c) => "\\" + c)}%`;

/* The project an idea is being built as, as this person may see it: public, or theirs, and not dropped or taken down. */
const VISIBLE = `p.id IS NOT NULL AND p.status<>'dropped' AND (p.hidden=0 OR EXISTS (SELECT 1 FROM members m WHERE m.project_id=p.id AND m.user_id=:me AND m.status='active'))`;
const SELECT = `SELECT i.*, u.name author_name, u.picture author_picture,
  (SELECT COUNT(*) FROM idea_votes v JOIN users vu ON vu.id=v.user_id AND vu.deleted=0 WHERE v.idea_id=i.id) votes,
  EXISTS (SELECT 1 FROM idea_votes v WHERE v.idea_id=i.id AND v.user_id=:me) voted,
  CASE WHEN ${VISIBLE} THEN p.id END pid, p.name pname, p.status pstatus
  FROM ideas i JOIN users u ON u.id=i.user_id LEFT JOIN projects p ON p.id=i.project_id AND p.college_id=i.college_id AND p.hidden<>1
  WHERE i.college_id=:college AND i.hidden=0 AND u.deleted=0 AND u.suspended=0`;

const shape = (r: Row, me: Row): Idea => ({
  id: r.id, title: r.title, about: r.about,
  skills: String(r.skills || "").split(",").filter(Boolean).map((k) => ({ key: k, label: label(k) })),
  author: { id: r.user_id, name: r.author_name, picture: r.author_picture ?? null },
  votes: r.votes, voted: !!r.voted, mine: r.user_id === me.id,
  project: r.pid ? { id: r.pid, name: r.pname, status: r.pstatus } : null,
  at: r.created_at,
});

/* The college's ideas. "top": most wanted first; "new": newest first; "open": nobody is building them yet. */
export function ideaList(me: Row, sort: IdeaSort = "top", q = "", limit = 80): Idea[] {
  const words = oneLine(q, 60).toLowerCase().split(" ").filter((w) => w.length > 1).slice(0, 4);
  const where = [sort === "open" ? `AND NOT (${VISIBLE})` : "",
    ...words.map((_, k) => `AND (i.title LIKE :w${k} ESCAPE '\\' OR i.about LIKE :w${k} ESCAPE '\\' OR i.skills LIKE :w${k} ESCAPE '\\')`)].join(" ");
  const order = sort === "new" ? "i.created_at DESC, i.id DESC" : "votes DESC, i.created_at DESC, i.id DESC";
  const params: Record<string, unknown> = { me: me.id, college: me.college_id, limit: Math.min(Math.max(1, Math.trunc(limit) || 1), 200) };
  words.forEach((w, k) => { params[`w${k}`] = likeWord(w); });
  return all(`${SELECT} ${where} ORDER BY ${order} LIMIT :limit`, params).map((r) => shape(r, me));
}

export function ideaById(me: Row, id: number): Idea | null {
  const r = get(`${SELECT} AND i.id=:id`, { me: me.id, college: me.college_id, id: Math.trunc(Number(id)) || 0 });
  return r ? shape(r, me) : null;
}

/* Posts an idea. At most five a day per person, and not one already on the board under the same title. */
export function postIdea(me: Row, title: unknown, about: unknown, skills: unknown): { id: number } | { error: string } {
  const t = oneLine(title, IDEA.titleMax), a = paragraphs(about, IDEA.aboutMax);
  if (t.length < IDEA.titleMin) return { error: "Say what the idea is in a few words." };
  const today = get("SELECT COUNT(*) n FROM ideas WHERE user_id=? AND created_at>?", me.id, now() - 86400)?.n ?? 0;
  if (today >= IDEA.perDay) return { error: "That is five ideas today. Post the next one tomorrow." };
  if (get("SELECT 1 FROM ideas WHERE college_id=? AND hidden=0 AND lower(title)=lower(?)", me.college_id, t))
    return { error: "That idea is already on the board. Add your vote to it instead." };
  const keys = [...new Set(parseSkills(String(skills ?? ""), IDEA.skills).map(canon))];
  const id = Number(run("INSERT INTO ideas (college_id, user_id, title, about, skills, created_at) VALUES (?,?,?,?,?,?)",
    me.college_id, me.id, t, a, keys.join(","), now()).lastInsertRowid);
  return { id };
}

/* "I want this" on someone else's idea, or taking it back. Returns the new count. */
export function voteIdea(me: Row, id: number, on: boolean): { votes: number; voted: boolean } | { error: string } {
  const i = get("SELECT i.* FROM ideas i JOIN users u ON u.id=i.user_id AND u.deleted=0 WHERE i.id=? AND i.college_id=? AND i.hidden=0", Math.trunc(Number(id)) || 0, me.college_id);
  if (!i) return { error: "That idea is not on the board any more." };
  if (i.user_id === me.id) return { error: "You posted this one, so it already counts as yours." };
  if (on) run("INSERT OR IGNORE INTO idea_votes (idea_id, user_id, created_at) VALUES (?,?,?)", i.id, me.id, now());
  else run("DELETE FROM idea_votes WHERE idea_id=? AND user_id=?", i.id, me.id);
  const votes = get("SELECT COUNT(*) n FROM idea_votes v JOIN users u ON u.id=v.user_id AND u.deleted=0 WHERE v.idea_id=?", i.id)!.n as number;
  return { votes, voted: on };
}

/* The person who posted it deletes it; a college admin takes it off the board (it is kept, hidden, for the record). */
export function removeIdea(me: Row, id: number): string | null {
  const i = get("SELECT * FROM ideas WHERE id=? AND college_id=? AND hidden=0", Math.trunc(Number(id)) || 0, me.college_id);
  if (!i) return "That idea is not on the board any more.";
  if (i.user_id === me.id) {
    run("DELETE FROM idea_votes WHERE idea_id=?", i.id);
    run("DELETE FROM ideas WHERE id=?", i.id);
    return null;
  }
  if (!me.admin) return "Only the person who posted it, or an admin, can remove an idea.";
  run("UPDATE ideas SET hidden=1 WHERE id=?", i.id);
  return null;
}

/* What the new-project form starts from: an idea still on the board at the person's college. */
export function ideaToBuild(me: Row, id: unknown): Row | null {
  const n = Math.trunc(Number(id)) || 0;
  return n ? get("SELECT i.* FROM ideas i JOIN users u ON u.id=i.user_id WHERE i.id=? AND i.college_id=? AND i.hidden=0 AND u.deleted=0", n, me.college_id) ?? null : null;
}
/* Someone is already building it: a project that is still going and was not taken down. */
const taken = (i: Row) => !!i.project_id && !!get("SELECT 1 FROM projects WHERE id=? AND hidden<>1 AND status<>'dropped'", i.project_id);

/* A project was started from an idea: link the two, unless a live project already has it. While the project is private
   nobody else hears of it; once it is public, whoever posted the idea is told (once). */
export function linkIdea(me: Row, ideaId: unknown, projectId: number, isPublic: boolean): boolean {
  const i = ideaToBuild(me, ideaId);
  if (!i || taken(i)) return false;
  run("UPDATE ideas SET project_id=?, built_at=NULL WHERE id=?", projectId, i.id);
  run("UPDATE projects SET idea_id=? WHERE id=?", i.id, projectId);
  if (isPublic) ideaGoesPublic(projectId, me.id);
  return true;
}

/* The project started from an idea is now public: the idea's author hears about it, the first time only, unless they
   are on its team or one of the two has blocked the other. */
export function ideaGoesPublic(projectId: number, actor: number) {
  const i = get("SELECT i.* FROM ideas i JOIN projects p ON p.idea_id=i.id AND p.id=i.project_id WHERE p.id=? AND i.built_at IS NULL", projectId);
  if (!i || run("UPDATE ideas SET built_at=? WHERE id=? AND built_at IS NULL", now(), i.id).changes !== 1) return;
  const team = all("SELECT user_id FROM members WHERE project_id=? AND status='active'", projectId).map((m) => m.user_id as number);
  const blocked = get("SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)", i.user_id, actor, actor, i.user_id);
  if (!team.includes(i.user_id) && !blocked) notify(i.user_id, `${NAME} started a project from your idea “${oneLine(i.title, 60)}”`, `/projects/${projectId}`, actor);
}

/* The idea a project came from, for its page. */
export function ideaOfProject(p: Row): { id: number; title: string; by: string; byId: number } | null {
  if (!p.idea_id) return null;
  const r = get("SELECT i.id, i.title, i.user_id, u.name FROM ideas i JOIN users u ON u.id=i.user_id WHERE i.id=? AND i.project_id=? AND i.college_id=? AND i.hidden=0 AND u.deleted=0",
    p.idea_id, p.id, p.college_id);
  return r ? { id: r.id, title: r.title, by: r.name, byId: r.user_id } : null;
}
