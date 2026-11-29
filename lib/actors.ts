import { get } from "./db";

/* How a stored person is shown. Lines about a person ("Riya joined the team as Backend") keep a slot for the name and
   the person's id instead (lib/identity.ts NAME and lineText); this is for the names pages put beside messages, tasks
   and reports. A deleted account's name is already "Deleted user" (lib/erase.js); `deleted` is checked as well, so a
   row read before that change shows it too. */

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
