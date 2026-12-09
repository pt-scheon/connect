import { all, get, type Row } from "./db";
import { standings, skillScores } from "./auth";
import { inboxRows } from "./notify";
import { dateFromDay } from "./teamspace";
import { plainText } from "./mentions";

/* Everything Connect holds about one person, for their own download (app/api/me/export). From team spaces it takes
   what they wrote or were given: their own chat messages and pins, tasks they made or were assigned, note pages
   only they wrote, calls they started or joined, and where they had read up to. Teammates' messages and pages others
   wrote stay out: those belong to the people who wrote them. */
export function exportData(me: Row) {
  const id = me.id;
  const { sub: _sub, ...profile } = me;
  const mine = (editors: string | null, createdBy: number, updatedBy: number) =>
    editors ? editors.split(",").filter(Boolean).every((x) => Number(x) === id) : createdBy === id && updatedBy === id;
  return {
    exported_at: new Date().toISOString(),
    profile,
    credit: standings().get(id) ?? null,
    sign_in_methods: all("SELECT sub FROM identities WHERE user_id=?", id).map((r) => String(r.sub).split(":")[0]),
    projects: all(`SELECT p.id, p.name, p.status, m.role, m.status AS membership, m.did FROM members m JOIN projects p ON p.id=m.project_id WHERE m.user_id=?`, id),
    join_requests: all("SELECT project_id, status FROM requests WHERE user_id=?", id),
    reviews_given: all("SELECT project_id, verdict, note FROM reviews WHERE reviewer_id=?", id),
    vouches_given: all("SELECT to_id, created_at FROM vouches WHERE from_id=?", id),
    vouches_received: all("SELECT from_id, created_at FROM vouches WHERE to_id=?", id),
    claims: all("SELECT text FROM claims WHERE user_id=?", id),
    clubs: all("SELECT c.name, cm.role, cm.confirmed FROM club_members cm JOIN clubs c ON c.id=cm.club_id WHERE cm.user_id=?", id),
    questions_and_answers: all("SELECT project_id, text, created_at FROM comments WHERE user_id=?", id),
    projects_followed: all("SELECT project_id, created_at FROM follows WHERE user_id=?", id),
    projects_opened_or_hidden: all("SELECT project_id, views, last_at, hidden FROM project_seen WHERE user_id=?", id),
    feedback_sent: all("SELECT kind, text, page, status, reply, created_at, replied_at FROM feedback WHERE user_id=?", id),
    messages: all("SELECT to_id, from_id, text, kind, file_name, file_size, created_at FROM messages WHERE from_id=? OR to_id=? ORDER BY id", id, id),
    notifications: inboxRows(id, 100000).map((n) => ({ text: n.text, href: n.href, seen: n.seen, created_at: n.created_at })),
    reports_filed: all("SELECT kind, target_id, reason, reason_kind, open, result, created_at FROM reports WHERE by_id=?", id),
    skills: [...(skillScores().get(id)?.values() ?? [])].map(({ label, score, conf, band, why }) => ({ skill: label, score, confidence: Math.round(conf * 100) / 100, band, why })),
    skill_ticks_given: all("SELECT project_id, user_id, skill FROM member_skills WHERE by_id=?", id),
    evidence: all("SELECT kind, title, url, file_name, skills, value, status, method, work_email, note, created_at, decided_at FROM evidence WHERE user_id=?", id),
    commissions_posted: all("SELECT id, title, brief, reward, money, status, doer_id, rating, paid_credit, created_at, closed_at FROM commissions WHERE client_id=?", id),
    commissions_done: all("SELECT id, title, reward, status, client_id, rating, rating_note, paid_credit, closed_at FROM commissions WHERE doer_id=?", id),
    commission_applications: all("SELECT commission_id, note, status, created_at FROM commission_apps WHERE user_id=?", id),
    credit_sent: all("SELECT to_id, amount, note, created_at FROM gifts WHERE from_id=?", id),
    credit_received: all("SELECT from_id, amount, note, created_at FROM gifts WHERE to_id=?", id),
    alumni_grants: get("SELECT COUNT(*) n FROM grants WHERE alum_id=?", id)?.n ?? 0,
    ideas_posted: all("SELECT id, title, about, skills, project_id, hidden, created_at FROM ideas WHERE user_id=? ORDER BY id", id),
    ideas_you_want: all("SELECT idea_id, created_at FROM idea_votes WHERE user_id=? ORDER BY created_at", id),
    // The week is the Monday it starts.
    weekly_checkins: all("SELECT project_id, week, done, next, stuck, created_at, updated_at FROM checkins WHERE user_id=? ORDER BY week, project_id", id)
      .map((c) => ({ ...c, week: dateFromDay(c.week) })),
    club_plans_going_to: all("SELECT r.plan_id, p.title, p.day, r.created_at FROM plan_rsvps r LEFT JOIN club_plans p ON p.id=r.plan_id WHERE r.user_id=? ORDER BY r.created_at", id),
    role_alerts_sent_to_you: all("SELECT role_id, created_at FROM role_alerts WHERE user_id=? ORDER BY created_at", id),
    // Mentions are shown with names, as in the chat. A deleted message keeps only that it was deleted.
    team_chat_messages_written: all(
      `SELECT project_id, id, kind, text, file_name, file_type, file_size, file_secs, reply_to, edited_at, deleted_at, deleted_kind, ref_kind, ref_id, created_at
       FROM team_messages WHERE user_id=? ORDER BY id`, id).map((m) => ({ ...m, text: plainText(m.text) })),
    team_chat_reactions_given: all("SELECT project_id, message_id, emoji, created_at FROM team_reactions WHERE user_id=? ORDER BY created_at", id),
    team_chat_mentions_of_you: all("SELECT project_id, message_id FROM team_mentions WHERE user_id=? ORDER BY message_id", id),
    team_chat_alert_settings: all("SELECT project_id, mute FROM team_prefs WHERE user_id=?", id),
    team_chat_read_up_to: all("SELECT project_id, last_id FROM team_reads WHERE user_id=?", id),
    team_chat_pins_made: all("SELECT project_id, message_id, created_at FROM team_pins WHERE by_id=?", id),
    team_tasks_made_or_assigned: all(
      `SELECT id, project_id, title, status, due, created_at, updated_at, done_at, deleted_at, created_by=? AS made_by_you, assignee_id=? AS assigned_to_you
       FROM team_tasks WHERE created_by=? OR assignee_id=? ORDER BY id`, id, id, id, id,
    ).map((t) => ({ ...t, due: dateFromDay(t.due), made_by_you: !!t.made_by_you, assigned_to_you: !!t.assigned_to_you })),
    team_task_changes_made: all("SELECT task_id, project_id, field, old, new, created_at FROM team_task_events WHERE user_id=? ORDER BY id", id),
    team_note_pages: all("SELECT id, project_id, title, icon, blocks, editors, created_by, updated_by, created_at, updated_at, deleted_at FROM team_notes WHERE created_by=? OR updated_by=? OR instr(COALESCE(editors, ''), ','||?||',')>0", id, id, id)
      .map((n) => {
        const only = mine(n.editors, n.created_by, n.updated_by);
        let blocks: unknown = null;
        if (only) try { blocks = JSON.parse(n.blocks); } catch { blocks = []; }
        return {
          id: n.id, project_id: n.project_id, title: n.title, icon: n.icon, created_by_you: n.created_by === id, created_at: n.created_at,
          updated_at: n.updated_at, deleted_at: n.deleted_at,
          // A page teammates also wrote in is theirs too: its title and dates come along, its words do not.
          blocks: only ? blocks : null, words_left_out: only ? undefined : "Teammates also wrote in this page, so its words are not in your export.",
        };
      }),
    team_calls_started: all("SELECT project_id, video, created_at, ended_at FROM team_calls WHERE started_by=?", id),
    team_calls_joined: all("SELECT k.project_id, k.video, c.joined_at, c.left_at FROM team_call_people c JOIN team_calls k ON k.id=c.call_id WHERE c.user_id=?", id),
  };
}
