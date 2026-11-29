import type Database from "better-sqlite3";

/* One-time upgrade of lines stored before people were kept as ids (lib/actors.ts).
   Team chat lines ("Riya joined the team as Backend"), inbox entries ("Riya sent you a message") and project timeline
   lines ("Riya joined as Backend") used to be stored with the person's name inside the text, so the name stayed even
   after they went anonymous or deleted their account. This finds the person each old line is about and adds their id
   and the rest of the line in the new columns. The old text itself is never changed: migrations only add.
   A line whose name matches nobody (an account deleted before this upgrade) gets the rest of the line and no id, so it
   shows "Someone". A line that cannot be read safely is left as it was; lib/actors.ts still hides anonymous people's
   real names in those when they are shown. Runs once per database. Takes the database as an argument because lib/db.ts
   runs it while opening the connection. */

export const BACKFILL = "actors-v1";

type U = { id: number; name: string; real_name: string | null; alias: string | null; deleted: number; college_id: number | null };

/* The rest of a team chat line after the person's name, as the app writes it now. */
const TEAM: RegExp[] = [/^joined the team as .+$/, /^was removed by the team$/, /^left the team$/, /^pinned a message$/, /^started a team (video|voice) call$/];

/* Inbox lines that start with the person's name: the rest of the line, as the app writes it now. */
const INBOX: RegExp[] = [
  /^says they are an alum of .+\. Approve them if that is true\.$/, /^asked to be verified as a member of .+$/, /^invited you to apply for .+ on .+$/,
  /^asked to join .+$/, /^vouched for you$/, /^says you were on their team at .+\. Confirm it if that is true\.$/, /^added evidence to check: .+$/,
  /^is funding .+$/, /^marked a payment as sent: .+$/, /^applied to do “.+”$/, /^marked the payment for “.+” as sent$/, /^sent you \d+ credit to use$/,
  /^asked about .+: .+$/, /^sent you a message$/, /^started a team (video|voice) call in .+$/, /^sent you a (photo|video|voice note|file)$/,
  /^asked to start a club: .+$/, /^invited you to join .+$/, /^joined .+$/,
];
/* Inbox lines that used to end with the name; now they start with it. [old line, how to write the rest now]. */
const INBOX_TAIL: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Missed (voice call|video call) from (.+)$/, (m) => `called you (missed ${m[1]})`],
  [/^(.+) was deleted by (.+)$/, (m) => `deleted ${m[1]}`],
];
/* Timeline lines: the person is already in updates.user_id; only the rest of the line is needed. */
const TIMELINE: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^.+? (posted the project)$/, (m) => m[1]], [/^.+? (made the project public)$/, (m) => m[1]], [/^.+? (joined as .+)$/, (m) => m[1]],
  [/^Funded by .+$/, () => "funded the project"],
];

/* Every way a person's name may have been written into old text: their name now, their real name while anonymous,
   their alias, and the name without the "(fake)" mark invented people carry. Longest first, so "Riya Patil" wins over "Riya". */
function spellings(u: U): string[] {
  const out = new Set<string>();
  for (const n of [u.name, u.real_name, u.alias]) {
    if (!n || n === "Deleted user") continue;
    out.add(n);
    if (n.endsWith(" (fake)")) out.add(n.slice(0, -7));
  }
  return [...out].filter((s) => s.length >= 2);
}

/* The one person in `people` whose name starts `text`, followed by a space and a known rest of the line. */
function byName(text: string, people: U[], rests: RegExp[]): { id: number; rest: string } | "ambiguous" | null {
  const hits = new Map<number, string>();
  for (const u of people)
    for (const s of spellings(u))
      if (text.startsWith(`${s} `)) {
        const rest = text.slice(s.length + 1);
        if (rests.some((r) => r.test(rest)) && (!hits.has(u.id) || rest.length < hits.get(u.id)!.length)) hits.set(u.id, rest);
      }
  if (!hits.size) return null;
  if (hits.size > 1) return "ambiguous";
  const [[id, rest]] = [...hits];
  return { id, rest };
}
/* Splits "<someone> <rest>" without knowing who, for names that match nobody now. */
function byShape(text: string, rests: RegExp[]): { who: string; rest: string } | null {
  for (let i = text.indexOf(" "); i > 0; i = text.indexOf(" ", i + 1)) {
    const rest = text.slice(i + 1);
    if (rests.some((r) => r.test(rest))) return { who: text.slice(0, i), rest };
  }
  return null;
}
const nameTaken = (who: string, people: U[]) => people.some((u) => spellings(u).includes(who));

export function backfillActors(d: Database.Database) {
  if (d.prepare("SELECT 1 FROM migrations WHERE name=?").get(BACKFILL)) return;
  const users = d.prepare("SELECT id, name, real_name, alias, deleted, college_id FROM users").all() as U[];
  const byId = new Map(users.map((u) => [u.id, u]));
  const membersOf = new Map<number, U[]>();
  for (const m of d.prepare("SELECT project_id, user_id FROM members").all() as { project_id: number; user_id: number }[]) {
    const u = byId.get(m.user_id);
    if (u) (membersOf.get(m.project_id) ?? membersOf.set(m.project_id, []).get(m.project_id)!).push(u);
  }
  const collegeOf = new Map<number | null, U[]>();
  for (const u of users) (collegeOf.get(u.college_id) ?? collegeOf.set(u.college_id, []).get(u.college_id)!).push(u);

  const setTeam = d.prepare("UPDATE team_messages SET actor_id=?, body=? WHERE id=?");
  for (const r of d.prepare("SELECT id, project_id, text FROM team_messages WHERE kind='system' AND body IS NULL AND actor_id IS NULL").all() as { id: number; project_id: number; text: string }[]) {
    const people = membersOf.get(r.project_id) ?? [];
    const hit = byName(r.text, people, TEAM);
    if (hit && hit !== "ambiguous") { setTeam.run(hit.id, hit.rest, r.id); continue; }
    if (hit === "ambiguous") continue;
    const shape = byShape(r.text, TEAM);
    if (shape && !nameTaken(shape.who, people)) setTeam.run(null, shape.rest, r.id);
  }

  const setNote = d.prepare("UPDATE notifications SET actor_id=?, body=? WHERE id=?");
  for (const r of d.prepare("SELECT n.id, n.text, n.href, u.college_id FROM notifications n LEFT JOIN users u ON u.id=n.user_id WHERE n.body IS NULL AND n.actor_id IS NULL").all() as { id: number; text: string; href: string; college_id: number | null }[]) {
    const text = String(r.text ?? "");
    const people = collegeOf.get(r.college_id) ?? [];
    // A chat or a teammate's evidence names the person in the link: /messages/12, /u/12?tab=work.
    const linked = /^\/messages\/(\d+)$/.exec(r.href ?? "")?.[1] ?? /^\/u\/(\d+)\?tab=work/.exec(r.href ?? "")?.[1];
    const tail = INBOX_TAIL.map(([re, f]) => [text.match(re), f] as const).find(([m]) => m);
    if (tail) {
      const [m, f] = tail;
      const who = m![m!.length - 1];
      const match = people.filter((u) => spellings(u).includes(who));
      const id = linked && byId.get(Number(linked)) ? Number(linked) : match.length === 1 ? match[0].id : null;
      if (id || !nameTaken(who, people)) setNote.run(id, f(m!), r.id);
      continue;
    }
    const pool = linked && byId.get(Number(linked)) ? [byId.get(Number(linked))!] : people;
    const hit = byName(text, pool, INBOX);
    if (hit && hit !== "ambiguous") { setNote.run(hit.id, hit.rest, r.id); continue; }
    if (hit === "ambiguous") continue;
    const shape = byShape(text, INBOX);
    // "joined …" alone is too loose to split a line by shape; only a name we know can mark it.
    if (shape && !/^joined /.test(shape.rest) && !nameTaken(shape.who, people)) setNote.run(linked ? Number(linked) : null, shape.rest, r.id);
  }

  const setLine = d.prepare("UPDATE updates SET body=? WHERE id=?");
  for (const r of d.prepare("SELECT id, text FROM updates WHERE kind='event' AND user_id IS NOT NULL AND body IS NULL").all() as { id: number; text: string }[]) {
    const t = TIMELINE.map(([re, f]) => [String(r.text ?? "").match(re), f] as const).find(([m]) => m);
    if (t) setLine.run(t[1](t[0]!), r.id);
  }
  d.prepare("INSERT OR IGNORE INTO migrations (name, at) VALUES (?, strftime('%s','now'))").run(BACKFILL);
}
