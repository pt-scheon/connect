import { all, type Row } from "./db";
import { isMember } from "./college";
import { label } from "./skills";
import { likeWord, oneLine } from "./ideas";

/* The command palette (⌘K): pages and actions anyone can open, and for members the projects, people, clubs, ideas and
   open commissions of their own college. Only what the person could already find by browsing: private projects only
   for their own team, and nobody suspended or deleted. */
export type JumpKind = "page" | "action" | "project" | "person" | "club" | "idea" | "commission";
export type JumpHit = { kind: JumpKind; key: string; title: string; sub: string; href: string };

const STATUS: Record<string, string> = { recruiting: "Needs people", building: "Building", review: "In review", shipped: "Shipped", dropped: "Dropped" };

type Page = [title: string, href: string, words: string, who: "all" | "user" | "member" | "admin", kind?: "action"];
const PAGES: Page[] = [
  ["Work", "/work", "projects board", "all"],
  ["People", "/people", "builders directory members", "all"],
  ["Colleges", "/colleges", "communities", "all"],
  ["How credit works", "/rules", "rules credit", "all"],
  ["Ideas", "/ideas", "problems wishes", "member"],
  ["Clubs", "/clubs", "events plans", "member"],
  ["Commissions", "/commissions", "gigs paid work", "member"],
  ["Funding", "/funding", "alumni grants money", "member"],
  ["Messages", "/messages", "chat dm direct", "member"],
  ["Inbox", "/inbox", "notifications alerts", "user"],
  ["Credit", "/credit", "ledger points", "user"],
  ["Your profile", "/u/me", "me resume", "user"],
  ["Rank and progress", "/u/me?tab=progress", "tier level", "user"],
  ["Settings", "/settings", "alerts privacy quiet hours account", "user"],
  ["Send feedback", "/feedback", "bug idea problem", "user"],
  ["Post a project", "/projects/new", "new start create", "member", "action"],
  ["Post an idea", "/ideas#post", "new wish problem", "member", "action"],
  ["Start a club", "/clubs#start", "new club", "member", "action"],
  ["Admin", "/admin", "moderate reports", "admin"],
];

const fits = (text: string, words: string[]) => words.every((w) => text.toLowerCase().includes(w));

/* Up to about twenty results for what was typed. With nothing typed: the pages, and the person's own projects. */
export function jump(me: Row | null, q: unknown): JumpHit[] {
  const words = oneLine(q, 60).toLowerCase().split(" ").filter(Boolean).slice(0, 4);
  const member = !!me?.onboarded && isMember(me);
  const allowed = (who: Page[3]) => who === "all" || (who === "user" && !!me?.onboarded) || (who === "member" && member) || (who === "admin" && !!me?.admin);
  const pages: JumpHit[] = PAGES.filter((p) => allowed(p[3]) && fits(`${p[0]} ${p[2]}`, words)).map(([title, href, , , kind]) => ({
    kind: kind ?? "page", key: `page:${href}`, title, sub: kind ? "Action" : "Page", href: href.replace("/u/me", `/u/${me?.id ?? 0}`),
  }));
  if (!member) return pages.slice(0, 8);

  const c = me!.college_id, id = me!.id;
  // Each word must appear somewhere in the row; LIKE is case-insensitive for ASCII in SQLite.
  const match = (cols: string[]) => words.map((_, k) => `AND (${cols.map((col) => `${col} LIKE :w${k} ESCAPE '\\'`).join(" OR ")})`).join(" ");
  const params: Record<string, unknown> = { c, me: id };
  words.forEach((w, k) => { params[`w${k}`] = likeWord(w); });
  const hits: JumpHit[] = [];

  const mine = "EXISTS (SELECT 1 FROM members m WHERE m.project_id=p.id AND m.user_id=:me AND m.status='active')";
  for (const p of all(`SELECT p.id, p.name, p.pitch, p.status, ${mine} mine FROM projects p WHERE p.college_id=:c AND (p.hidden=0 OR (p.hidden=2 AND ${mine}))
      ${words.length ? match(["p.name", "p.pitch"]) : `AND ${mine}`} ORDER BY mine DESC, (p.status='dropped') ASC, p.created_at DESC LIMIT 6`, params))
    hits.push({ kind: "project", key: `project:${p.id}`, title: p.name, sub: `${STATUS[p.status] ?? p.status}${p.mine ? " · Your team" : ""} · ${oneLine(p.pitch, 70)}`, href: `/projects/${p.id}` });
  if (!words.length) return [...hits, ...pages];

  // People as the college's People page lists them. Someone anonymous is found by their alias only.
  const said = (k: number) => `(u.name LIKE :w${k} ESCAPE '\\' OR (COALESCE(u.anon,0)=0 AND (u.branch LIKE :w${k} ESCAPE '\\' OR u.skills LIKE :w${k} ESCAPE '\\')))`;
  for (const u of all(`SELECT u.id, u.name, u.branch, u.skills, u.anon FROM users u WHERE u.college_id=:c AND u.role='student' AND u.verified=1 AND u.onboarded=1
      AND u.suspended=0 AND COALESCE(u.deleted,0)=0 ${words.map((_, k) => `AND ${said(k)}`).join(" ")} ORDER BY (u.id=:me) DESC, u.name LIMIT 6`, params)) {
    const skills = u.anon ? "" : String(u.skills || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 3).map(label).join(", ");
    hits.push({ kind: "person", key: `person:${u.id}`, title: u.name, sub: (u.anon ? "" : [u.branch, skills].filter(Boolean).join(" · ")) || "Member", href: `/u/${u.id}` });
  }
  for (const k of all(`SELECT k.id, k.name, k.about FROM clubs k WHERE k.college_id=:c AND k.status='active' ${match(["k.name", "k.about"])} ORDER BY k.name LIMIT 4`, params))
    hits.push({ kind: "club", key: `club:${k.id}`, title: k.name, sub: oneLine(k.about, 70) || "Club", href: `/clubs/${k.id}` });
  // Counted as on the board: the person who posted it, plus everyone who wants it too.
  for (const i of all(`SELECT i.id, i.title, 1 + (SELECT COUNT(*) FROM idea_votes v JOIN users vu ON vu.id=v.user_id AND vu.deleted=0 WHERE v.idea_id=i.id) wants
      FROM ideas i JOIN users u ON u.id=i.user_id AND u.deleted=0 AND u.suspended=0
      WHERE i.college_id=:c AND i.hidden=0 ${match(["i.title", "i.about", "i.skills"])} ORDER BY wants DESC, i.created_at DESC LIMIT 4`, params))
    hits.push({ kind: "idea", key: `idea:${i.id}`, title: i.title, sub: `Idea · ${i.wants} ${i.wants === 1 ? "wants" : "want"} this`, href: `/ideas?q=${encodeURIComponent(i.title.slice(0, 40))}#idea-${i.id}` });
  for (const m of all(`SELECT m.id, m.title, m.reward FROM commissions m WHERE m.college_id=:c AND m.hidden=0 AND m.status='open'
      ${match(["m.title", "m.brief"])} ORDER BY m.created_at DESC LIMIT 3`, params))
    hits.push({ kind: "commission", key: `commission:${m.id}`, title: m.title, sub: `Open commission · ${m.reward} credit`, href: `/commissions/${m.id}` });
  return [...pages.slice(0, 4), ...hits];
}
