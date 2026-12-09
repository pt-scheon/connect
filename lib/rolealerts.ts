import { all, get, run, now } from "./db";
import { notify } from "./notify";
import { canon, label, parseSkills } from "./skills";
import { needsFor } from "./relevance";

/* Role alerts: when a public project opens a role, people at the college who said they are open to projects, and whose
   own skills fit it, get one inbox note. Each person hears about a role once, and about three roles a day at most, so
   it never turns into noise. Turned off in Settings ("Tell me when a project needs my skills"). */
export const ROLE_ALERTS = { perDay: 3, maxPeople: 40 };

/* What a role asks for: the skills its lead listed, or else what its title says ("Backend" reads as Node, Python, SQL…),
   the same way suggestions read it (lib/relevance.ts). A title that names no skill ("Helper") alerts nobody until the
   lead lists some, which sends the alerts then. */
function roleNeeds(roleId: number, title: string): string[] {
  const listed = all("SELECT skill, importance FROM role_skills WHERE role_id=? ORDER BY importance DESC", roleId).map((r) => ({ skill: canon(r.skill), importance: r.importance as number }));
  return [...new Set(needsFor(String(title ?? ""), listed).list.map((n) => n.skill))];
}

/* Sends the alerts for one role. Returns who was told. Safe to call again: nobody hears about the same role twice. */
export function alertRole(roleId: number): number[] {
  const r = get(`SELECT r.*, p.name pname, p.lead_id, p.college_id, p.status pstatus, p.hidden phidden FROM roles r JOIN projects p ON p.id=r.project_id
    JOIN colleges c ON c.id=p.college_id AND c.status='active' WHERE r.id=? AND r.open=1`, Math.trunc(Number(roleId)) || 0);
  if (!r || r.phidden !== 0 || !["recruiting", "building"].includes(r.pstatus)) return [];
  const needs = roleNeeds(r.id, r.title);
  if (!needs.length) return [];
  const people = all(`SELECT u.id, u.skills FROM users u
    WHERE u.college_id=? AND u.deleted=0 AND u.suspended=0 AND u.onboarded=1 AND u.verified=1 AND u.role='student'
      AND u.open_to_join=1 AND COALESCE(u.role_alerts,1)=1
      AND u.id NOT IN (SELECT user_id FROM members WHERE project_id=? AND status='active')
      AND u.id NOT IN (SELECT user_id FROM requests WHERE project_id=?)
      AND NOT EXISTS (SELECT 1 FROM role_alerts a WHERE a.role_id=? AND a.user_id=u.id)
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=u.id AND b.blocked_id=?) OR (b.user_id=? AND b.blocked_id=u.id))
      AND (SELECT COUNT(*) FROM role_alerts a WHERE a.user_id=u.id AND a.created_at>?) < ?`,
    r.college_id, r.project_id, r.project_id, r.id, r.lead_id, r.lead_id, now() - 86400, ROLE_ALERTS.perDay);
  const fits = people
    .map((u) => ({ id: u.id as number, match: needs.filter((k) => parseSkills(String(u.skills || ""), 30).includes(k)) }))
    .filter((u) => u.match.length)
    .sort((a, b) => b.match.length - a.match.length || a.id - b.id)
    .slice(0, ROLE_ALERTS.maxPeople);
  const title = String(r.title).slice(0, 60);
  for (const u of fits) {
    run("INSERT OR IGNORE INTO role_alerts (role_id, user_id, created_at) VALUES (?,?,?)", r.id, u.id, now());
    const skills = u.match.slice(0, 3).map(label).join(", ");
    notify(u.id, `${r.pname} is looking for ${title}, and it fits your ${skills}`, `/projects/${r.project_id}#roles`);
  }
  return fits.map((u) => u.id);
}
