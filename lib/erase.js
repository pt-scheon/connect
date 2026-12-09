/* What deleting an account erases, all in one place. deleteAccount (app/actions.ts) runs it when someone deletes theirs,
   and scripts/clean-deleted.js runs it again for accounts deleted before it existed. Plain JavaScript, because that
   script runs on the server with only node.

   Erased: the person's details, inbox, questions and answers, notes, posts, ideas, check-ins, messages, calls and files, and the copies of
   what they typed in other people's inboxes. Kept: what teammates' signed history and credit are worked out from (their
   place in teams, splits, vouches, ticks, reviews, whether their evidence checked out, and that they were an admin when they
   signed for skills), and what belongs to a team or community (projects, team notes and tasks, clubs, commissions, funding, reports).

   A notice says whose words it quotes in notifications.author_id. For one written before that column, the writer is the
   record it was copied from: the same words, in the same place, at that moment. With that record gone too (a question
   taken down, a request withdrawn), it is the name in the notice. */
const crypto = require("node:crypto");

const FAKE = " (fake)"; // lib/sample.ts
const bare = (name) => (name.endsWith(FAKE) ? name.slice(0, -FAKE.length) : name);
// The two kinds of alias there have been.
const aliasLike = (name) => /^Anon [1-9]\d{7,8}$|^[a-z]+-[a-z]+\d{3}$/.test(bare(name));
/* Text shortened as the writers shorten it. SQLite stores half an emoji as a replacement mark, hence toWellFormed. */
const cut = (text, max) => (text.length > max ? text.slice(0, max - 3) + "..." : text).toWellFormed();
/* A notice is written straight after its record: at most some minutes later, when an email had to go out in between. */
const SECONDS_AFTER = 600, SECONDS_BEFORE = 2;
const ENDED = JSON.stringify({ status: "ended", by: null });

/* What a deleted account's row holds. Not listed, so kept: id, role, verified, onboarded, college_id, created_at and
   session_v, which credit and community scoping read and which do not say who it was. */
const BLANK = {
  name: "Deleted user", email: null, email_verified: 0, college_email: null, picture: null, branch: "", grad_year: null, about: "", skills: "", resume: null,
  github: "", linkedin: "", website: "", photo_key: null, photo_mime: null, anon: 0, alias: null, real_name: null, real_picture: null,
  admin: 0, super: 0, suspended: 1, deleted: 1, open_to_join: 0, email_notes: 0, follow_notes: 0, calls_on: 0, dm_from: "all", two_step: 1, stats_on: 1,
  last_login_at: null, last_login_ua: "", inbox_prev: 0, inbox_read_at: 0, terms_at: null, role_alerts: 0, quiet_from: -1, quiet_to: -1, quiet_calls: 1,
};

/* ---------- notices that quote someone, from before author_id ---------- */

const named = (u, who) => [u.name, u.real_name].some((n) => n && bare(n) === bare(who));
/* Could this person have been shown as `who`? Names only ever change to an alias, back, or to "Deleted user". */
const wentBy = (u, who) => named(u, who) || who === "Someone" || (!!u.alias && aliasLike(who));
/* Could this account have written a notice whose record is gone? */
const couldBe = (q, u) => (!q.at || u.created_at <= q.at)
  && (q.kind === "feedback" || (q.kind === "reply" ? q.team.has(u.id) : !!q.college && u.college_id === q.college));

function quotes(db) {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const rows = all("SELECT * FROM notifications WHERE author_id IS NULL AND (href LIKE '/projects/%' OR href LIKE '/admin%' OR href LIKE '/u/%')");
  if (!rows.length) return [];
  const users = new Map(all("SELECT id, name, real_name, alias, deleted, college_id, created_at FROM users").map((u) => [u.id, u]));
  const seen = new Map();
  const once = (key, read) => (seen.has(key) ? seen.get(key) : seen.set(key, read()).get(key));
  const project = (id) => once(`project:${id}`, () => {
    const p = all("SELECT name, college_id FROM projects WHERE id=?", id)[0];
    const updates = all("SELECT user_id, kind, text, created_at FROM updates WHERE project_id=?", id).map((u) => ({ ...u, text: String(u.text ?? "") }));
    const renamed = updates.filter((u) => u.kind === "event" && u.text.startsWith("Renamed from ")).map((u) => u.text.slice(13));
    return {
      college: p?.college_id, names: [...(p ? [p.name] : []), ...renamed], updates: updates.filter((u) => u.text),
      team: new Set(all("SELECT user_id FROM members WHERE project_id=?", id).map((m) => m.user_id)),
    };
  });

  /* Of the records that fit, whose: the name in the notice decides first, then the moment. */
  function writers(records, at, who) {
    let fit = records.filter((r) => !at || !r.at || (r.at >= at - SECONDS_AFTER && r.at <= at + SECONDS_BEFORE));
    if (who) {
      const people = fit.map((r) => ({ ...r, u: users.get(r.by) })).filter((r) => r.u);
      const exact = people.filter((r) => named(r.u, who));
      fit = exact.length ? exact : people.filter((r) => r.u.deleted || wentBy(r.u, who));
    }
    const away = (r) => (at && r.at ? Math.abs(at - r.at) : 0);
    const nearest = Math.min(...fit.map(away));
    return [...new Set(fit.filter((r) => away(r) === nearest).map((r) => r.by))];
  }

  const out = [];
  for (const n of rows) {
    const text = String(n.text ?? ""), href = String(n.href ?? ""), at = n.created_at ?? 0, to = users.get(n.user_id);
    const about = href.match(/^\/projects\/(\d+)(#questions|#requests)?$/), mate = href.match(/^\/u\/(\d+)\?tab=work#evidence$/);
    const p = about ? project(Number(about[1])) : null;
    let kind = "", who = null, records = [];
    if (p && about[2] === "#questions") {
      const asked = /^(.+?) asked about /s.exec(text);
      kind = !asked || p.names.some((name) => text.startsWith(`${name} replied: `)) ? "reply" : "question";
      if (kind === "question") who = asked[1];
      records = once(`comments:${about[1]}`, () => all("SELECT user_id, text, created_at FROM comments WHERE project_id=?", about[1]))
        .filter((c) => text.endsWith(`: ${cut(c.text, 60)}`) && (kind === "question" || p.team.has(c.user_id)))
        .map((c) => ({ by: c.user_id, at: c.created_at }));
    } else if (p && about[2] === "#requests") {
      const asked = /^(.+?) asked to join .*: ".*"$/s.exec(text);
      if (!asked) continue; // no note in it
      kind = "note"; who = asked[1];
      records = once(`requests:${about[1]}`, () => all("SELECT q.user_id, q.note, r.title FROM requests q JOIN roles r ON r.id=q.role_id WHERE q.project_id=? AND q.note<>''", about[1]))
        .filter((q) => text.endsWith(` as ${q.title}: "${cut(q.note, 80)}"`)).map((q) => ({ by: q.user_id }));
    } else if (p) {
      // A follower's copy, "Project: what was posted". Events make the same shape, and are nobody's words.
      if (!text.includes(": ")) continue;
      records = p.updates.filter((u) => p.names.some((name) => text === `${name}: ${cut(u.text, 90)}`))
        .map((u) => ({ by: u.kind === "post" ? u.user_id : 0, at: u.created_at }));
      if (!records.length) continue;
      kind = "post";
    } else if (href === "/admin#evidence") {
      const added = /^(.+?) added evidence to check: /s.exec(text);
      if (!added) continue;
      kind = "evidence"; who = added[1];
      records = once(`evidence:${to?.college_id}`, () => all("SELECT user_id, title, created_at FROM evidence WHERE college_id=?", to?.college_id ?? null))
        .filter((e) => e.title && text === `${who} added evidence to check: ${e.title}`).map((e) => ({ by: e.user_id, at: e.created_at }));
    } else if (mate && Number(mate[1]) !== n.user_id && text.includes(" says you were on their team at ")) {
      kind = "teammate"; // its link is the writer's profile
      records = [{ by: Number(mate[1]) }];
    } else if (href === "/admin/feedback" && text.startsWith("New feedback (")) {
      kind = "feedback";
      records = once("feedback", () => all("SELECT user_id, text, created_at FROM feedback"))
        .filter((f) => text.endsWith(`): ${cut(f.text, 80)}`)).map((f) => ({ by: f.user_id, at: f.created_at }));
    } else continue;
    out.push({
      id: n.id, to: n.user_id, kind, who, at, team: p?.team, college: p ? p.college : to?.college_id,
      // A line that holds the writer's id in place of their name says so itself.
      by: who && n.actor_id ? [n.actor_id] : writers(records, at, who),
    });
  }
  return out;
}

const quotedBy = (q, u) => (q.by.length ? q.by.includes(u.id) : couldBe(q, u) && (q.kind === "reply" || (!!q.who && wentBy(u, q.who))));

/* ---------- erasing ---------- */

function tally() {
  /** @type {Record<string, number>} */
  const done = {};
  return { done, add: (what, n) => { if (n) done[what] = (done[what] ?? 0) + n; } };
}

const has = (db, table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
const hasColumn = (db, table, column) => has(db, table) && db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

/** Erases one account. Run it inside a transaction, and remove the files it returns. Running it again changes nothing.
   @param {import("better-sqlite3").Database} db
   @param {number} id
   @returns {{ files: string[], done: Record<string, number> }} */
function eraseAccount(db, id) {
  const { done, add } = tally();
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(id);
  if (!u) return { files: [], done };
  const all = (sql) => db.prepare(sql).all({ id });
  const run = (what, sql, more = {}) => add(what, db.prepare(sql).run({ id, ...more }).changes);

  const files = [
    ...all("SELECT file_key FROM evidence WHERE user_id=:id"),
    ...all("SELECT file_key FROM messages WHERE from_id=:id OR to_id=:id"),
    ...all("SELECT file_key FROM team_messages WHERE user_id=:id"),
  ].map((r) => r.file_key).concat(u.photo_key);
  for (const s of all("SELECT files FROM shares WHERE user_id=:id")) {
    try { for (const f of JSON.parse(s.files)) files.push(f.key); } catch { /* not a list, so it names no file */ }
  }

  run("their inbox", "DELETE FROM notifications WHERE user_id=:id");
  // The copies, while the records and names that show whose they are still exist.
  run("notices quoting them", "DELETE FROM notifications WHERE author_id=:id");
  for (const q of quotes(db)) if (quotedBy(q, u)) run("notices quoting them", "DELETE FROM notifications WHERE id=:notice", { notice: q.id });

  run("questions and answers", "DELETE FROM comments WHERE user_id=:id");
  // A post leaves an empty row: when the project last moved, and that they did their part, are its history.
  run("posts", "UPDATE updates SET text='' WHERE user_id=:id AND kind='post' AND text<>''");
  run("join requests", "DELETE FROM requests WHERE user_id=:id AND status='pending'");
  run("notes they wrote", "UPDATE requests SET note='' WHERE user_id=:id AND note<>''");
  run("commission applications", "DELETE FROM commission_apps WHERE user_id=:id AND status='pending'");
  run("notes they wrote", "UPDATE commission_apps SET note='' WHERE user_id=:id AND note<>''");
  run("notes they wrote", "UPDATE gifts SET note='' WHERE from_id=:id AND note<>''");
  run("open commissions", "UPDATE commissions SET status='cancelled' WHERE client_id=:id AND status='open'");
  // One that nobody took is nobody else's record, so the brief and how they would have paid go.
  run("open commissions", "UPDATE commissions SET brief='', money_note='' WHERE client_id=:id AND doer_id IS NULL AND (brief<>'' OR money_note<>'')");
  // Judged evidence keeps only how it was judged. Their credibility weighs the vouches and ticks they gave teammates.
  run("evidence", "DELETE FROM evidence WHERE user_id=:id AND status NOT IN ('verified','rejected')");
  run("evidence", `UPDATE evidence SET kind='', title='', url='', file_key=NULL, file_name=NULL, file_type=NULL, skills='', value='', method='', teammate_id=NULL,
    work_email=NULL, code=NULL, code_expires=NULL, decided_by=NULL, note='', decided_at=NULL WHERE user_id=:id AND title<>''`);
  run("feedback", "DELETE FROM feedback WHERE user_id=:id");
  run("lines on their resume", "DELETE FROM claims WHERE user_id=:id");
  run("shares not sent", "DELETE FROM shares WHERE user_id=:id");

  run("messages", "DELETE FROM messages WHERE from_id=:id OR to_id=:id");
  // SQLite gives a deleted newest row's id to the next one. So a pin lets go of its message (a negative id, which none
  // has) and keeps only who pinned and when, and call signals are only blanked: an open tab skips a signal whose id it
  // has already been sent. They expire in two minutes anyway.
  run("pins", "UPDATE team_pins SET message_id=-rowid WHERE message_id IN (SELECT id FROM team_messages WHERE user_id=:id)");
  // Reactions and mentions they made or got on their messages, a reported message's copy for the admins, and their
  // chat settings. Older databases may not have these tables yet.
  const theirs = "SELECT id FROM team_messages WHERE user_id=:id";
  if (has(db, "team_reactions")) run("team chat", `DELETE FROM team_reactions WHERE user_id=:id OR message_id IN (${theirs})`);
  if (has(db, "team_mentions")) run("team chat", `DELETE FROM team_mentions WHERE user_id=:id OR message_id IN (${theirs})`);
  if (has(db, "team_prefs")) run("team chat", "DELETE FROM team_prefs WHERE user_id=:id");
  if (hasColumn(db, "reports", "snapshot"))
    run("team chat", `UPDATE reports SET snapshot=NULL, file_key=NULL WHERE kind='team_message' AND (snapshot IS NOT NULL OR file_key IS NOT NULL) AND target_id IN (${theirs})`);
  run("team chat", "DELETE FROM team_messages WHERE user_id=:id");
  run("calls", `INSERT INTO call_signals (call_id, to_id, to_device, type, payload, created_at)
    SELECT id, CASE caller_id WHEN :id THEN callee_id ELSE caller_id END, NULL, 'ended', :ended, :at
    FROM voice_calls WHERE (caller_id=:id OR callee_id=:id) AND status IN ('ringing','active')`, { ended: ENDED, at: Math.floor(Date.now() / 1000) });
  run("calls", "UPDATE call_signals SET type='ended', payload=:ended WHERE type<>'ended' AND call_id IN (SELECT id FROM voice_calls WHERE caller_id=:id OR callee_id=:id)", { ended: ENDED });
  run("calls", "DELETE FROM voice_calls WHERE caller_id=:id OR callee_id=:id");
  run("calls", "DELETE FROM team_call_people WHERE user_id=:id");
  run("calls", "DELETE FROM team_signals WHERE to_id=:id OR from_id=:id");
  // Notes and tasks belong to the team, so they stay ("Deleted user" as their author), and their tasks are left unassigned.
  run("assigned tasks", "UPDATE team_tasks SET assignee_id=NULL WHERE assignee_id=:id");

  // Proof check reports list the team's GitHub accounts and commit counts. Reports on their projects go (anyone allowed
  // can run a new one); one run after the account went only goes if it still links them to an account.
  for (const r of all("SELECT id, report FROM proof_checks WHERE project_id IN (SELECT project_id FROM members WHERE user_id=:id)")) {
    if (u.deleted) {
      try { if (!JSON.parse(r.report).members.some((m) => m.userId === id && (m.login || m.matchedBy))) continue; } catch { /* unreadable: it goes */ }
    }
    run("proof check reports", "DELETE FROM proof_checks WHERE id=:report", { report: r.id });
  }

  for (const [what, table, column] of [
    ["sign-in", "identities", "user_id"], ["sign-in", "codes", "user_id"], ["sign-in", "login_codes", "user_id"], ["sign-in", "trusted_devices", "user_id"], ["sign-in", "push_subs", "user_id"],
    ["visits", "activity", "user_id"], ["visits", "project_seen", "user_id"], ["visits", "team_reads", "user_id"],
    ["follows, clubs and invitations", "follows", "user_id"], ["follows, clubs and invitations", "club_members", "user_id"], ["follows, clubs and invitations", "review_invites", "reviewer_id"],
  ]) run(what, `DELETE FROM ${table} WHERE ${column}=:id`);
  run("blocks", "DELETE FROM blocks WHERE user_id=:id OR blocked_id=:id");
  // Ideas they posted go, with the votes on them (a project started from one stays, no longer linked), and so do their
  // votes, their weekly check-ins, the plans they said they were going to and which role alerts they were sent.
  if (has(db, "ideas")) {
    run("ideas", "DELETE FROM idea_votes WHERE user_id=:id OR idea_id IN (SELECT id FROM ideas WHERE user_id=:id)");
    run("ideas", "DELETE FROM ideas WHERE user_id=:id");
  }
  if (has(db, "checkins")) run("check-ins", "DELETE FROM checkins WHERE user_id=:id");
  if (has(db, "plan_rsvps")) run("follows, clubs and invitations", "DELETE FROM plan_rsvps WHERE user_id=:id");
  if (has(db, "role_alerts")) run("visits", "DELETE FROM role_alerts WHERE user_id=:id");
  // That they were ever anonymous stays, without when, so nothing that hides who they were stops hiding it.
  run("account details", "UPDATE users SET anon_since=0 WHERE id=:id AND anon_since<>0");
  // An admin's tick counts for more (lib/skills.ts), so that they were one outlives the admin flag.
  if (u.admin && !u.deleted) run("account details", "UPDATE users SET was_admin=1 WHERE id=:id");

  // Only columns this database has: one the app adds on start may not be there yet in an older copy.
  const present = new Set(db.prepare("PRAGMA table_info(users)").all().map((c) => c.name));
  const columns = Object.keys(BLANK).filter((c) => present.has(c));
  run("account details", `UPDATE users SET ${columns.map((c) => `${c}=:${c}`).join(", ")}, sub=CASE WHEN sub LIKE 'deleted:%' THEN sub ELSE :sub END
    WHERE id=:id AND (sub NOT LIKE 'deleted:%' OR ${columns.map((c) => `${c} IS NOT :${c}`).join(" OR ")})`, { ...BLANK, sub: `deleted:${id}:${crypto.randomUUID()}` });

  return { files: [...new Set(files.filter(Boolean))], done };
}

/** For accounts deleted before this existed: copies whose record and writer's name went with the account. Such a notice
   goes if a deleted account could have written it, unless it names someone who is still here. Those are listed, and if
   only one person has that name it is put down as theirs, so it stays once the name has been taken out of the line.
   @param {import("better-sqlite3").Database} db
   @returns {{ done: Record<string, number>, kept: number[] }} */
function eraseOrphans(db) {
  const { done, add } = tally();
  const kept = [];
  const users = db.prepare("SELECT id, name, deleted, college_id, created_at FROM users").all();
  const gone = users.filter((u) => u.deleted), here = users.filter((u) => !u.deleted);
  if (!gone.length) return { done, kept };
  for (const q of quotes(db)) {
    if (q.by.length || q.kind === "post" || !gone.some((u) => couldBe(q, u))) continue;
    const namesakes = q.who ? here.filter((u) => couldBe(q, u) && bare(u.name) === bare(q.who)) : [];
    if (!namesakes.length) add("notices quoting them", db.prepare("DELETE FROM notifications WHERE id=?").run(q.id).changes);
    else {
      kept.push(q.id);
      if (namesakes.length === 1) add("notices put down to someone still here", db.prepare("UPDATE notifications SET author_id=? WHERE id=?").run(namesakes[0].id, q.id).changes);
    }
  }
  // Only deleting an account removes a team message, so a pin without its own message is left from one.
  add("pins", db.prepare("UPDATE team_pins SET message_id=-rowid WHERE message_id>0 AND NOT EXISTS (SELECT 1 FROM team_messages t WHERE t.id=team_pins.message_id AND t.project_id=team_pins.project_id AND t.created_at<=team_pins.created_at)").run().changes);
  return { done, kept };
}

module.exports = { eraseAccount, eraseOrphans };
