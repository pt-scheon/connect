import { all } from "./db";
import { shownName } from "./actors";

/* Team chat mentions are stored as ids, never names: "@[12]" for a person and "@[team]" for everyone on the team.
   These helpers show them with the names people have now (their alias while anonymous, "Deleted user" after
   deletion). Kept apart from lib/teamchat.ts so the hub and the live digest can use them without importing it. */
export const TOKEN = /@\[(team|\d{1,9})\]/g;
export const tokenIds = (text: string): number[] =>
  [...String(text ?? "").matchAll(TOKEN)].map((m) => Number(m[1])).filter((n) => n > 0);
/* Shows the mention tokens in a message as names: "@[12]" becomes "@Riya Patil", "@[team]" becomes "@team". */
export const renderTokens = (text: string, nameOf: (id: number) => string | undefined): string =>
  String(text ?? "").replace(TOKEN, (_, x: string) => (x === "team" ? "@team" : `@${nameOf(Number(x)) ?? "someone"}`));
export const marks = (n: number) => Array.from({ length: n }, () => "?").join(",");
/* The names people have now, for these ids. */
export function namesFor(ids: Iterable<number>): Map<number, string> {
  const list = [...new Set(ids)].filter((x) => x > 0);
  if (!list.length) return new Map();
  return new Map(all(`SELECT id, name, deleted FROM users WHERE id IN (${marks(list.length)})`, ...list).map((r) => [r.id as number, shownName(r.name, r.deleted)]));
}
/* A message's text with its mentions shown as names, for previews, alerts and exports. */
export function plainText(text: string): string {
  const names = namesFor(tokenIds(text));
  return renderTokens(text, (id) => names.get(id));
}

/* Unread team chat messages for a person (bind their id twice): from teammates, not themselves, not people they
   blocked, and not deleted. Connect's own lines count too, except those about something the person did themselves. */
export const UNREAD_WHERE = "deleted_at IS NULL AND COALESCE(user_id, actor_id, 0)<>? AND (user_id IS NULL OR user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?))";
