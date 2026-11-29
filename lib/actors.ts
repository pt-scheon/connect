import { all, get } from "./db";

/* Lines about a person ("Riya joined the team as Backend", "Riya sent you a message", "Riya joined as Backend") are
   stored as the person's id plus the rest of the line ("joined the team as Backend"), never with their name inside.
   They are put together when shown, from the name the person has now: their alias while anonymous, "Deleted user"
   after they delete their account. Lines from before this (lib/backfill.ts could not place them) are shown as stored,
   with the real name of anyone now anonymous swapped for their alias. */

export const DELETED = "Deleted user";

/* The name to show for a stored person, from the users row joined in (name and deleted). */
export const shownName = (name: unknown, deleted: unknown, fallback = "Someone"): string =>
  name == null ? fallback : deleted ? DELETED : String(name);

/* The name to show for one person by id. */
export function nameOf(id: number | null | undefined): string {
  if (!id) return "Someone";
  const u = get("SELECT name, deleted FROM users WHERE id=?", id);
  return u ? shownName(u.name, u.deleted) : "Someone";
}

/* A stored line as it is shown. `actor` is the shown name of the row's person (null when the row has none). */
export function lineText(r: { body?: string | null; text?: string | null }, actor: string | null, scrub?: (s: string) => string): string {
  if (r.body != null) return `${actor ?? "Someone"} ${r.body}`;
  const t = String(r.text ?? "");
  return scrub ? scrub(t) : t;
}

/* Swaps the real names of people now anonymous for their aliases, in text stored before names were kept as ids. */
export function scrubFor(people: { real_name: string | null; name: string }[]): (s: string) => string {
  const pairs: [string, string][] = [];
  for (const p of people) {
    if (!p.real_name || p.real_name === p.name) continue;
    pairs.push([p.real_name, p.name]);
    if (p.real_name.endsWith(" (fake)")) pairs.push([p.real_name.slice(0, -7), p.name]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  return (s) => pairs.reduce((t, [from, to]) => (from.length > 2 ? t.split(from).join(to) : t), s);
}
/* Anonymous people who are or were on a project, and anonymous people at a college. */
export const projectScrub = (projectId: number) =>
  scrubFor(all("SELECT u.real_name, u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? AND u.anon=1", projectId));
export const collegeScrub = (collegeId: number | null | undefined) =>
  scrubFor(collegeId ? all("SELECT real_name, name FROM users WHERE college_id=? AND anon=1", collegeId) : []);

/* Account deletion: the person's name leaves every stored line, old ones included. Lines with an id only need the
   name-free rest copied over the old text; lines from before ids get each spelling of the name replaced. Runs inside
   deleteAccount's transaction, before the name itself is wiped. */
export function forgetNameInLines(u: { id: number; name: string; real_name?: string | null; alias?: string | null; college_id?: number | null }, run: (sql: string, ...a: unknown[]) => unknown) {
  run("UPDATE team_messages SET text=body WHERE actor_id=? AND body IS NOT NULL", u.id);
  run("UPDATE notifications SET text=body WHERE actor_id=? AND body IS NOT NULL", u.id);
  run("UPDATE updates SET text=body WHERE user_id=? AND body IS NOT NULL", u.id);
  const names = new Set<string>();
  for (const n of [u.name, u.real_name, u.alias]) if (n && n !== DELETED && n.length > 2) { names.add(n); if (n.endsWith(" (fake)")) names.add(n.slice(0, -7)); }
  for (const n of [...names].sort((a, b) => b.length - a.length)) {
    run(`UPDATE team_messages SET text=replace(text, ?, ?) WHERE kind='system' AND body IS NULL AND instr(text, ?)>0
         AND project_id IN (SELECT project_id FROM members WHERE user_id=?)`, n, DELETED, n, u.id);
    run(`UPDATE updates SET text=replace(text, ?, ?) WHERE body IS NULL AND instr(text, ?)>0
         AND project_id IN (SELECT project_id FROM members WHERE user_id=?)`, n, DELETED, n, u.id);
    if (u.college_id)
      run(`UPDATE notifications SET text=replace(text, ?, ?) WHERE body IS NULL AND instr(text, ?)>0
           AND user_id IN (SELECT id FROM users WHERE college_id=?)`, n, DELETED, n, u.college_id);
  }
}
