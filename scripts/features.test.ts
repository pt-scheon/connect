/* Tests for ideas, weekly check-ins, club plan RSVPs and calendar files, role alerts, quiet hours, README badges and the
   command palette. Uses a throwaway database, never the real one. Run with: npm test. */
import "./throwaway-db";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

/* The little of Next.js that actions and routes need outside a request. */
const req = createRequire(path.join(process.cwd(), "package.json"));
const jar = new Map<string, string>();
Object.assign(req("next/headers"), {
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers(),
});
Object.assign(req("next/cache"), { revalidatePath: () => {} });
Object.assign(req("next/server"), { after: () => {} });

const DAY = 86400, IST = 19800;

async function setup() {
  const { all, get, run, now, TABLES } = await import("../lib/db");
  const { sessionToken } = await import("../lib/auth");
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  const college = (slug: string, status = "active") =>
    Number(run("INSERT INTO colleges (slug, name, domains, status, created_at) VALUES (?,?,?,?,?)", slug, slug, `${slug}.example`, status, now()).lastInsertRowid);
  const here = college("here"), there = college("there");
  let n = 0;
  type U = { admin?: number; verified?: number; role?: string; skills?: string; open?: number; college?: number; anon?: number; name?: string };
  const user = (o: U = {}) => {
    n++;
    const id = Number(run(`INSERT INTO users (sub, name, verified, onboarded, college_id, admin, role, skills, open_to_join, anon, created_at) VALUES (?,?,?,1,?,?,?,?,?,?,?)`,
      `f:${n}:${Math.random()}`, o.name ?? `Person ${n}`, o.verified ?? 1, o.college ?? here, o.admin ?? 0, o.role ?? "student", o.skills ?? "", o.open ?? 0, o.anon ?? 0, now()).lastInsertRowid);
    return get("SELECT * FROM users WHERE id=?", id)!;
  };
  const fresh = (u: { id: number }) => get("SELECT * FROM users WHERE id=?", u.id)!;
  const project = (lead: { id: number; college_id: number }, o: { name?: string; status?: string; hidden?: number; pot?: number; team?: { id: number }[] } = {}) => {
    const id = Number(run("INSERT INTO projects (name, pitch, status, lead_id, college_id, created_at, hidden, pot) VALUES (?,?,?,?,?,?,?,?)",
      o.name ?? `Project ${++n}`, "A thing", o.status ?? "recruiting", lead.id, lead.college_id, now(), o.hidden ?? 0, o.pot ?? 0).lastInsertRowid);
    for (const m of [lead, ...(o.team ?? [])]) run("INSERT INTO members (project_id, user_id, role) VALUES (?,?,'Builder')", id, m.id);
    return id;
  };
  const as = (u: { id: number } | null) => {
    if (!u) return void jar.delete("sid");
    jar.set("sid", sessionToken(u.id, fresh(u).session_v ?? 0));
  };
  const inbox = (u: { id: number }) => all("SELECT text, href FROM notifications WHERE user_id=? ORDER BY id", u.id);
  return { all, get, run, now, here, there, college, user, fresh, project, as, inbox };
}

/* ---------- ideas ---------- */

test("ideas: posting checks the title, repeats and a daily limit, and keeps skills tidy", async () => {
  const { user, get } = await setup();
  const I = await import("../lib/ideas");
  const me = user();
  assert.match(String((I.postIdea(me, "  hi ", "", "") as { error: string }).error), /few words/);
  const r = I.postIdea(me, "  A   map of\u0000 every tap  ", "Line one\r\n\r\n\r\n\r\nLine two", "React, react, Node.js, figma, Go, Rust, C");
  assert.ok("id" in r);
  const row = get("SELECT * FROM ideas WHERE id=?", r.id);
  assert.equal(row.title, "A map of every tap");
  assert.equal(row.about, "Line one\n\nLine two");
  assert.ok(row.skills.split(",").length <= I.IDEA.skills && !/react.*react/.test(row.skills), row.skills);
  assert.match(String((I.postIdea(user(), "a MAP of every tap", "", "") as { error: string }).error), /already on the board/);
  for (let k = 0; k < 4; k++) assert.ok("id" in I.postIdea(me, `Another idea number ${k}`, "", ""));
  assert.match(String((I.postIdea(me, "One idea too many", "", "") as { error: string }).error), /five ideas today/);
});

test("ideas: votes, sorting, search and who can remove them, inside one college", async () => {
  const { user, there, get } = await setup();
  const I = await import("../lib/ideas");
  const a = user(), b = user(), c = user(), admin = user({ admin: 1 }), away = user({ college: there });
  const quiet = (I.postIdea(a, "Quiet study room finder", "", "") as { id: number }).id;
  const loud = (I.postIdea(b, "100% attendance tracker_v2", "", "python") as { id: number }).id;
  assert.match(String((I.voteIdea(a, quiet, true) as { error: string }).error), /already counts/);
  assert.deepEqual(I.voteIdea(b, quiet, true), { votes: 1, voted: true });
  assert.deepEqual(I.voteIdea(b, quiet, true), { votes: 1, voted: true }, "voting twice counts once");
  assert.deepEqual(I.voteIdea(c, quiet, true), { votes: 2, voted: true });
  assert.deepEqual(I.voteIdea(c, quiet, false), { votes: 1, voted: false });
  assert.match(String((I.voteIdea(away, quiet, true) as { error: string }).error), /not on the board/);
  assert.deepEqual(I.ideaList(away), [], "another college sees none of them");

  assert.deepEqual(I.ideaList(c, "top").map((i) => i.id), [quiet, loud]);
  assert.deepEqual(I.ideaList(c, "new").map((i) => i.id), [loud, quiet]);
  assert.deepEqual(I.ideaList(c, "top", "100%").map((i) => i.id), [loud], "% is a character, not a wildcard");
  assert.deepEqual(I.ideaList(c, "top", "_v2").map((i) => i.id), [loud]);
  assert.deepEqual(I.ideaList(c, "top", "PYTHON").map((i) => i.id), [loud], "skills are searched too");
  const seen = I.ideaList(b, "top").find((i) => i.id === quiet)!;
  assert.equal(seen.voted, true);
  assert.equal(seen.mine, false);

  assert.match(String(I.removeIdea(c, quiet)), /Only the person/);
  assert.equal(I.removeIdea(admin, loud), null);
  assert.equal(get("SELECT hidden FROM ideas WHERE id=?", loud).hidden, 1, "an admin hides it, for the record");
  assert.equal(I.removeIdea(a, quiet), null);
  assert.equal(get("SELECT 1 FROM ideas WHERE id=?", quiet), undefined);
  assert.equal(get("SELECT 1 FROM idea_votes WHERE idea_id=?", quiet), undefined, "its votes go with it");
  const again = (I.postIdea(a, "Something newer to build", "", "") as { id: number }).id;
  assert.ok(again > quiet, "an idea's number is never given to a newer one");
});

test("ideas: building one links it, a private project stays private, and its author hears once it is public", async () => {
  const { user, project, inbox, get, run } = await setup();
  const I = await import("../lib/ideas");
  const author = user(), builder = user(), mate = user(), other = user();
  const idea = (I.postIdea(author, "Lost and found board", "", "") as { id: number }).id;
  const p = project(builder, { hidden: 2, team: [mate] });
  assert.equal(I.linkIdea(builder, idea, p, false), true);
  assert.deepEqual(inbox(author), [], "nobody hears of a private project");
  assert.equal(I.ideaById(other, idea)!.project, null, "others still see it as open");
  assert.deepEqual(I.ideaList(other, "open").map((i) => i.id), [idea]);
  assert.equal(I.ideaById(mate, idea)!.project!.id, p, "the team sees what they are building");
  assert.equal(I.linkIdea(other, idea, project(other), true), false, "a second project does not take it over");

  run("UPDATE projects SET hidden=0 WHERE id=?", p);
  I.ideaGoesPublic(p, builder.id);
  I.ideaGoesPublic(p, builder.id);
  assert.equal(inbox(author).length, 1, "told once");
  assert.match(inbox(author)[0].text, /started a project from your idea “Lost and found board”/);
  assert.equal(I.ideaById(other, idea)!.project!.id, p);
  assert.deepEqual(I.ideaList(other, "open"), []);
  assert.deepEqual(I.ideaOfProject(get("SELECT * FROM projects WHERE id=?", p)), { id: idea, title: "Lost and found board", by: author.name, byId: author.id });

  run("UPDATE projects SET status='dropped' WHERE id=?", p);
  assert.equal(I.ideaById(other, idea)!.project, null, "a dropped project frees the idea");
  const next = project(other);
  assert.equal(I.linkIdea(other, idea, next, true), true);
  assert.equal(I.ideaOfProject(get("SELECT * FROM projects WHERE id=?", p)), null, "only the project building it now is linked");

  const shunned = user(), told = inbox(author).length;
  run("INSERT INTO blocks (user_id, blocked_id) VALUES (?,?)", author.id, shunned.id);
  const second = (I.postIdea(author, "Hostel laundry queue", "", "") as { id: number }).id;
  assert.equal(I.linkIdea(shunned, second, project(shunned), true), true);
  assert.equal(inbox(author).length, told, "nobody hears from someone they blocked");
});

test("ideas: the action checks the college, and a project form can only start from one there", async () => {
  const { user, there, as } = await setup();
  const I = await import("../lib/ideas");
  const A = await import("../app/idea-actions");
  const me = user(), away = user({ college: there }), unverified = user({ verified: 0 });
  const idea = (I.postIdea(me, "Shared bike map", "", "") as { id: number }).id;
  assert.equal(I.ideaToBuild(away, idea), null);
  as(unverified);
  assert.match(String(((await A.voteIdeaAction(idea, true)) as { error: string }).error), /Verify/);
  as(away);
  assert.match(String(((await A.voteIdeaAction(idea, true)) as { error: string }).error), /not on the board/);
  as(user());
  assert.deepEqual(await A.voteIdeaAction(idea, true), { votes: 1, voted: true });
});

/* ---------- weekly check-ins ---------- */

test("check-ins: a week starts on Monday in India time", async () => {
  const C = await import("../lib/checkins");
  // Monday 7 December 2026, 00:00 in India.
  const monday = Date.UTC(2026, 11, 7) / 1000 - IST;
  const w = C.weekOf(monday);
  assert.equal(new Date(w * DAY * 1000).getUTCDay(), 1);
  assert.equal(C.weekOf(monday - 1), w - 7, "Sunday night belongs to the week before");
  assert.equal(C.weekOf(monday + 7 * DAY - 1), w, "and the next Sunday night to this one");
  assert.equal(C.weekLabel(w), "7 Dec");
});

test("check-ins: one per person a week, rewritten or cleared, and the pulse counts the team", async () => {
  const { user, project, run, get } = await setup();
  const C = await import("../lib/checkins");
  const lead = user(), mate = user(), gone = user();
  const p = project(lead, { team: [mate, gone] });
  assert.match(String((C.saveCheckin(p, lead.id, { done: "  ", next: "", stuck: "" }) as { error: string }).error), /at least one line/);
  assert.deepEqual(C.saveCheckin(p, lead.id, { done: "Shipped the  login\n\n\n\nflow", next: "Tests" }), { first: true, removed: false });
  assert.deepEqual(C.saveCheckin(p, lead.id, { done: "Shipped login", next: "Tests", stuck: "CI is slow" }), { first: false, removed: false });
  assert.equal(get("SELECT COUNT(*) n FROM checkins WHERE project_id=?", p).n, 1);
  assert.equal(C.myCheckin(p, lead.id).stuck, "CI is slow");
  assert.equal(C.saveCheckin(p, mate.id, { done: "x".repeat(900) }) && C.myCheckin(p, mate.id).done.length, C.CHECKIN.max);
  C.saveCheckin(p, gone.id, { done: "Left soon after" });
  run("UPDATE members SET status='left' WHERE project_id=? AND user_id=?", p, gone.id);

  let pulse = C.pulseOf(p);
  assert.equal(pulse.team, 2);
  assert.equal(pulse.checkedIn, 2, "someone who left is not counted");
  assert.equal(pulse.streak, 1);
  // Two weeks before this one as well, then a gap.
  const w = C.weekOf();
  for (const k of [w - 7, w - 14, w - 28]) run("INSERT INTO checkins (project_id, user_id, week, done, created_at, updated_at) VALUES (?,?,?,'x',0,0)", p, lead.id, k);
  pulse = C.pulseOf(p);
  assert.equal(pulse.streak, 3);
  assert.equal(pulse.weeks.length, C.CHECKIN.weeks);
  assert.deepEqual(pulse.weeks.slice(-3).map((x) => x.n), [1, 1, 3]);
  assert.deepEqual(C.saveCheckin(p, lead.id, { done: "", next: "", stuck: "" }), { first: false, removed: true });
  assert.equal(C.pulseOf(p).streak, 3, "the others still checked in this week");
  run("DELETE FROM checkins WHERE week=?", w);
  assert.equal(C.pulseOf(p).streak, 2, "last week still counts while this one is young");
  assert.equal(C.pulseOf(p).checkedIn, 0);

  const weeks = C.checkinsOf(p);
  assert.equal(weeks[0].week, w, "this week comes first, even when nobody has written yet");
  assert.ok(weeks.every((k) => k.week === w || k.entries.length), "empty older weeks are left out");
});

test("check-ins: only the team reads and writes them, and the first one a week tells the chat", async () => {
  const { user, project, as, all, there } = await setup();
  const A = await import("../app/checkin-actions");
  const lead = user(), mate = user(), outsider = user(), away = user({ college: there });
  const p = project(lead, { team: [mate] });
  for (const who of [outsider, away, null]) {
    as(who);
    assert.ok("error" in (await A.loadCheckins(p)));
    assert.ok("error" in (await A.saveMyCheckin(p, { done: "Sneaky" })));
  }
  as(mate);
  const r = await A.saveMyCheckin(p, { done: "Wired the API", next: "Docs", stuck: "" });
  assert.ok("weeks" in r && r.weeks[0].entries[0].done === "Wired the API");
  await A.saveMyCheckin(p, { done: "Wired the API and the docs" });
  await A.saveMyCheckin(p, { done: "", next: "", stuck: "" });
  await A.saveMyCheckin(p, { done: "Wired it again" });
  const lines = all("SELECT text, actor_id FROM team_messages WHERE project_id=? AND kind='system'", p);
  assert.equal(lines.length, 1, "one line a week, not one per edit, even after clearing it and writing it again");
  assert.match(lines[0].text, /checked in for the week/);
  assert.equal(lines[0].actor_id, mate.id);
  const { unreadTeam } = await import("../lib/teamchat");
  assert.equal(unreadTeam(p, mate.id), 0, "your own check-in is not news to you");
  assert.equal(unreadTeam(p, lead.id), 1);
});

/* ---------- club plans ---------- */

test("plans: going, counts, faces, and only live plans at your college", async () => {
  const { user, run, now, there, get } = await setup();
  const P = await import("../lib/plans");
  const lead = user(), people = Array.from({ length: 7 }, () => user()), away = user({ college: there });
  const club = Number(run("INSERT INTO clubs (name, about, lead_id, college_id, status) VALUES ('Robotics','',?,?,'active')", lead.id, lead.college_id).lastInsertRowid);
  const shut = Number(run("INSERT INTO clubs (name, about, lead_id, college_id, status) VALUES ('Waiting','',?,?,'pending')", lead.id, lead.college_id).lastInsertRowid);
  const today = Math.floor((now() + IST) / DAY) * DAY - IST;
  const plan = (c: number, day: number, title = "Build night") => Number(run("INSERT INTO club_plans (club_id, title, day, place, created_by, created_at) VALUES (?,?,?,'Lab 2',?,?)", c, title, day, lead.id, now()).lastInsertRowid);
  const soon = plan(club, today + 2 * DAY), later = plan(club, today + 20 * DAY), past = plan(club, today - 3 * DAY), hidden = plan(shut, today + DAY);
  for (const u of people) assert.ok("going" in P.rsvp(u, soon, true));
  assert.deepEqual(P.rsvp(people[0], soon, true), { going: 7, on: true }, "twice counts once");
  assert.deepEqual(P.rsvp(people[0], soon, false), { going: 6, on: false });
  for (const [who, id] of [[people[1], past], [people[1], hidden], [away, soon]] as const) assert.ok("error" in P.rsvp(who, id, true));
  const g = P.goingTo([soon, later], people[3].id);
  assert.equal(g.get(soon)!.n, 6);
  assert.equal(g.get(soon)!.mine, true);
  assert.equal(g.get(soon)!.faces.length, 5);
  assert.equal(g.get(soon)!.faces[0].id, people[3].id, "you come first");
  assert.deepEqual(g.get(later), { n: 0, mine: false, faces: [] });
  assert.deepEqual(P.comingUp(people[3]).map((x) => x.id), [soon], "two weeks ahead, open clubs only");
  assert.deepEqual(P.comingUp(away), []);
  assert.equal(get("SELECT COUNT(*) n FROM plan_rsvps").n, 6);
});

test("plans: calling one off tells who was going, and a deleted club takes its answers with it", async () => {
  const { user, run, now, inbox, get } = await setup();
  const C = await import("../lib/clubs");
  const P = await import("../lib/plans");
  const lead = user({ admin: 1 }), going = user(), alsoLead = user();
  const id = C.requestClub(lead, "Astronomy Club", "Stars") as number;
  const club = () => get("SELECT * FROM clubs WHERE id=?", id);
  const today = Math.floor((now() + IST) / DAY) * DAY - IST;
  const plan = (t: string) => Number(run("INSERT INTO club_plans (club_id, title, day, created_by, created_at) VALUES (?,?,?,?,?)", id, t, today + DAY, lead.id, now()).lastInsertRowid);
  const a = plan("Star party"), b = plan("Telescope night");
  P.rsvp(going, a, true); P.rsvp(lead, a, true); P.rsvp(alsoLead, b, true);
  assert.equal(C.removePlan(lead, club(), a), null);
  assert.equal(inbox(going).length, 1);
  assert.match(inbox(going)[0].text, /Astronomy Club called off “Star party” on /);
  assert.deepEqual(inbox(lead), [], "not whoever called it off");
  assert.equal(get("SELECT COUNT(*) n FROM plan_rsvps WHERE plan_id=?", a).n, 0);
  assert.equal(C.deleteClub(lead, club(), "Astronomy Club"), null);
  assert.equal(get("SELECT COUNT(*) n FROM plan_rsvps").n, 0);
});

test("plans: a calendar file is escaped, folded and dated in India time", async () => {
  const P = await import("../lib/plans");
  assert.equal(P.icsText("a;b,c\\d\r\ne\u0007"), "a\\;b\\,c\\\\d\\ne ");
  const long = "चाय ".repeat(40);
  for (const line of P.icsFold(`SUMMARY:${long}`).split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, `${Buffer.byteLength(line)} octets`);
  assert.equal(P.icsFold(`SUMMARY:${long}`).split("\r\n").map((l, i) => (i ? l.slice(1) : l)).join(""), `SUMMARY:${long}`, "unfolds to the same line");
  const day = Date.UTC(2026, 11, 25) / 1000 - IST; // midnight in India on 25 December
  const ics = P.planIcs({ id: 9, title: "Carols; and, cake", about: "Bring\na mug", place: "Hall B", day, club_id: 3, club_name: "Choir" }, "https://connect.example", "connect.example");
  assert.ok(ics.endsWith("\r\n") && !/[^\r]\n/.test(ics), "every line ends in CRLF");
  assert.match(ics, /\r\nDTSTART;VALUE=DATE:20261225\r\n/);
  assert.match(ics, /\r\nDTEND;VALUE=DATE:20261226\r\n/);
  assert.match(ics, /\r\nSUMMARY:Carols\\; and\\, cake · Choir\r\n/);
  assert.match(ics, /\r\nUID:plan-9@connect\.example\r\n/);
  assert.match(ics.replace(/\r\n /g, ""), /DESCRIPTION:Bring\\na mug\\n\\nPlan of Choir on Connect: https:\/\/connect\.example\/clubs\/3#plans/);
});

test("plans: the calendar route is for signed-in members of that college", async () => {
  const { user, run, now, as, there } = await setup();
  const { GET } = await import("../app/api/plans/[id]/ics/route");
  const lead = user(), me = user(), away = user({ college: there });
  const club = Number(run("INSERT INTO clubs (name, about, lead_id, college_id, status) VALUES ('Film','',?,?,'active')", lead.id, lead.college_id).lastInsertRowid);
  const plan = Number(run("INSERT INTO club_plans (club_id, title, day, created_by, created_at) VALUES (?,?,?,?,?)", club, 'Screening: "Rāga" / night', now() + DAY, lead.id, now()).lastInsertRowid);
  const get = (id: string) => GET(new Request(`http://localhost/api/plans/${id}/ics`), { params: Promise.resolve({ id }) });
  as(null);
  assert.equal((await get(String(plan))).status, 401);
  as(away);
  assert.equal((await get(String(plan))).status, 404);
  as(me);
  assert.equal((await get("1e3")).status, 404);
  const res = await get(String(plan));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/calendar; charset=utf-8");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const cd = res.headers.get("content-disposition")!;
  assert.match(cd, /^attachment; filename="Screening Rga night\.ics"; filename\*=UTF-8''Screening%20R%C4%81ga%20night\.ics$/);
  assert.match(await res.text(), /BEGIN:VCALENDAR/);
});

/* ---------- role alerts ---------- */

test("role alerts: people open to projects whose skills fit hear once, three a day at most", async () => {
  const { user, project, run, inbox, there, get, now } = await setup();
  const { alertRole } = await import("../lib/rolealerts");
  const lead = user({ skills: "React" });
  const fits = user({ skills: "React, Figma", open: 1 }), alsoFits = user({ skills: "Node.js", open: 1 });
  const closed = user({ skills: "React", open: 0 }), off = user({ skills: "React", open: 1 }), unverified = user({ skills: "React", open: 1, verified: 0 });
  const away = user({ skills: "React", open: 1, college: there }), blocked = user({ skills: "React", open: 1 }), blocker = user({ skills: "React", open: 1 });
  const mate = user({ skills: "React", open: 1 }), asked = user({ skills: "React", open: 1 }), other = user({ skills: "Python", open: 1 });
  run("UPDATE users SET role_alerts=0 WHERE id=?", off.id);
  run("INSERT INTO blocks (user_id, blocked_id) VALUES (?,?)", lead.id, blocked.id);
  run("INSERT INTO blocks (user_id, blocked_id) VALUES (?,?)", blocker.id, lead.id);
  const p = project(lead, { name: "Campus Eats", team: [mate] });
  const role = (title: string, skills: string[]) => {
    const id = Number(run("INSERT INTO roles (project_id, title) VALUES (?,?)", p, title).lastInsertRowid);
    for (const [k, s] of skills.entries()) run("INSERT INTO role_skills (role_id, skill, importance) VALUES (?,?,?)", id, s, 3 - k);
    return id;
  };
  const r1 = role("Frontend", ["react", "node"]);
  run("INSERT INTO requests (role_id, project_id, user_id) VALUES (?,?,?)", r1, p, asked.id);
  assert.deepEqual(alertRole(r1).sort(), [fits.id, alsoFits.id].sort());
  assert.match(inbox(fits)[0].text, /^Campus Eats is looking for Frontend, and it fits your React$/);
  assert.equal(inbox(fits)[0].href, `/projects/${p}#roles`);
  assert.deepEqual(alertRole(r1), [], "nobody hears about the same role twice");
  for (const u of [closed, off, unverified, away, blocked, blocker, mate, asked, other, lead]) assert.deepEqual(inbox(u), [], `user ${u.id}`);

  for (const t of ["Second", "Third", "Fourth"]) alertRole(role(t, ["react"]));
  assert.equal(inbox(fits).length, 3, "three a day at most");
  run("UPDATE role_alerts SET created_at=? WHERE user_id=?", now() - 2 * DAY, fits.id);
  alertRole(role("Fifth", ["react"]));
  assert.equal(inbox(fits).length, 4, "and more the next day");

  // A role with no skills listed is read from its title; one that names no skill waits until the lead lists some.
  run("INSERT INTO project_skills (project_id, skill) VALUES (?, 'python')", p);
  assert.deepEqual(alertRole(role("Helper", [])), [], "not guessed from the project's skills");
  assert.deepEqual(alertRole(role("Backend", [])).sort(), [alsoFits.id, other.id].sort(), "Backend reads as Node and Python");
  assert.match(inbox(other)[0].text, /looking for Backend, and it fits your Python$/);
  // Private, closed and finished projects alert nobody.
  const priv = project(lead, { hidden: 2 }), done = project(lead, { status: "shipped" });
  for (const q of [priv, done]) {
    const r = Number(run("INSERT INTO roles (project_id, title) VALUES (?, 'Anything')", q).lastInsertRowid);
    run("INSERT INTO role_skills (role_id, skill) VALUES (?, 'python')", r);
    assert.deepEqual(alertRole(r), []);
  }
  const shut = role("Closed role", ["python"]);
  run("UPDATE roles SET open=0 WHERE id=?", shut);
  assert.deepEqual(alertRole(shut), []);
  assert.equal(get("SELECT COUNT(*) n FROM notifications WHERE user_id=?", other.id).n, 1);
});

/* ---------- quiet hours ---------- */

test("quiet hours: wrap past midnight, can let calls ring, and are read in India time", async () => {
  const Q = await import("../lib/quiet");
  assert.equal(Q.inQuiet(22, 7, 23), true);
  assert.equal(Q.inQuiet(22, 7, 3), true);
  assert.equal(Q.inQuiet(22, 7, 7), false, "the end hour is awake");
  assert.equal(Q.inQuiet(22, 7, 21), false);
  assert.equal(Q.inQuiet(9, 17, 9), true);
  assert.equal(Q.inQuiet(9, 17, 17), false);
  for (const [f, t] of [[-1, 7], [22, -1], [5, 5], [24, 3], [1.5, 3]]) assert.equal(Q.inQuiet(f, t, 4), false, `${f}-${t} is off`);
  assert.deepEqual(["", "x", "07", "7", "23", "24", "-1", "3.5"].map(Q.hourSetting), [-1, -1, 7, 7, 23, -1, -1, -1]);
  assert.equal(Q.hourName(0), "12 am");
  assert.equal(Q.hourName(12), "12 pm");
  assert.equal(Q.hourName(23), "11 pm");
  // 17:30 UTC is 23:00 in India.
  const night = Date.UTC(2026, 11, 9, 17, 30);
  assert.equal(Q.hourIST(night), 23);
  const u = { quiet_from: 22, quiet_to: 7, quiet_calls: 1 };
  assert.equal(Q.quietNow(u, "other", night), true);
  assert.equal(Q.quietNow(u, "call", night), false, "calls still ring");
  assert.equal(Q.quietNow({ ...u, quiet_calls: 0 }, "call", night), true);
  assert.equal(Q.quietNow(u, "other", Date.UTC(2026, 11, 9, 6)), false, "the middle of the day");

  const { user, run } = await setup();
  const { quiet } = await import("../lib/push");
  const me = user();
  assert.equal(quiet(me.id, { type: "msg" } as never, night), false, "off until set");
  run("UPDATE users SET quiet_from=22, quiet_to=7, quiet_calls=0 WHERE id=?", me.id);
  assert.equal(quiet(me.id, { type: "msg" } as never, night), true);
  assert.equal(quiet(me.id, { type: "call-end" } as never, night), true, "a call and its end go together");
});

test("quiet hours and role alerts are saved from Settings", async () => {
  const { user, as, fresh } = await setup();
  const A = await import("../app/actions");
  const { formOf, redirectedTo } = await import("../lib/bridge");
  const me = user();
  as(me);
  const save = async (fields: Record<string, string>) => {
    const fd = formOf({});
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    try { await A.saveSettings(fd); } catch (e) { assert.ok(redirectedTo(e) !== null, String(e)); }
    return fresh(me);
  };
  let u = await save({ back: "/settings", quiet_from: "23", quiet_to: "6", quiet_calls: "on", role_alerts: "on" });
  assert.deepEqual([u.quiet_from, u.quiet_to, u.quiet_calls, u.role_alerts], [23, 6, 1, 1]);
  u = await save({ back: "/settings", quiet_from: "23", quiet_to: "23" });
  assert.deepEqual([u.quiet_from, u.quiet_to, u.quiet_calls, u.role_alerts], [-1, -1, 0, 0], "the same hour twice is off");
  u = await save({ back: "/settings", quiet_from: "99", quiet_to: "6" });
  assert.deepEqual([u.quiet_from, u.quiet_to], [-1, -1]);
});

/* ---------- README badge ---------- */

test("badge: says what the public page says, and nothing about projects without one", async () => {
  const { user, project, run, college } = await setup();
  const B = await import("../lib/badge");
  const { GET } = await import("../app/api/badge/[id]/route");
  const lead = user();
  const live = project(lead, { status: "shipped", pot: 120 }), demo = project(lead, { status: "shipped", pot: 40 });
  const priv = project(lead, { status: "shipped", hidden: 2, pot: 120 }), building = project(lead, { status: "building" });
  const shut = college("shut", "pending");
  const elsewhere = project(user({ college: shut }), { status: "shipped", pot: 120 });
  assert.equal(B.badgeKind(live), "live");
  assert.equal(B.badgeKind(demo), "demo");
  for (const id of [priv, building, elsewhere, 999999, "x", -1]) assert.equal(B.badgeKind(id), "plain", String(id));
  const body = async (id: string) => {
    const res = await GET(new Request(`http://localhost/api/badge/${id}`), { params: Promise.resolve({ id }) });
    assert.equal(res.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.match(res.headers.get("content-security-policy")!, /default-src 'none'/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    return res.text();
  };
  assert.match(await body(`${live}.svg`), /live and in use/);
  assert.equal(await body(String(priv)), await body("999999"), "a private project's badge is the plain one, byte for byte");
  assert.equal(await body("<script>"), await body("999999"));
  const svg = B.badgeSvg("plain", `<a href="x">&'`);
  assert.ok(!svg.includes("<a ") && svg.includes("&lt;a href=&quot;x&quot;&gt;&amp;&apos;"));
  run("UPDATE projects SET hidden=1 WHERE id=?", live);
  assert.equal(B.badgeKind(live), "plain", "taken down by an admin");
});

/* ---------- command palette ---------- */

test("palette: finds only what the person could find by browsing", async () => {
  const { user, project, run, there, now } = await setup();
  const { jump } = await import("../lib/jump");
  const me = user({ name: "Mira Kale" }), mate = user({ name: "Nikhil Rao", skills: "Rust" }), admin = user({ admin: 1, name: "Admin Person" });
  const anon = user({ name: "Anon 48213097", skills: "Kotlin", anon: 1 });
  run("UPDATE users SET branch='Mechanical' WHERE id=?", anon.id);
  const away = user({ name: "Nikhil Faraway", college: there }), banned = user({ name: "Nikhil Banned" }), gone = user({ name: "Nikhil Gone" });
  run("UPDATE users SET suspended=1 WHERE id=?", banned.id);
  run("UPDATE users SET deleted=1 WHERE id=?", gone.id);
  const mine = project(me, { name: "Solar Tracker", hidden: 2 });
  const theirs = project(mate, { name: "Solar Secret", hidden: 2 }), taken = project(mate, { name: "Solar Banned", hidden: 1 });
  const open = project(mate, { name: "Solar Public" });
  project(away, { name: "Solar Elsewhere" });
  run("INSERT INTO clubs (name, about, lead_id, college_id, status) VALUES ('Solar Club','Panels',?,?,'active'), ('Solar Waiting','',?,?,'pending')", mate.id, me.college_id, mate.id, me.college_id);
  run("INSERT INTO commissions (college_id, client_id, title, brief, reward, created_at) VALUES (?,?,'Solar map','x',5,?)", me.college_id, mate.id, now());
  run("INSERT INTO commissions (college_id, client_id, title, brief, reward, created_at, hidden) VALUES (?,?,'Solar hidden','x',5,?,1)", me.college_id, mate.id, now());

  const titles = (who: Parameters<typeof jump>[0], q: string) => jump(who, q).map((h) => `${h.kind}:${h.title}`);
  const solar = titles(me, "solar");
  assert.ok(solar.includes("project:Solar Tracker") && solar.includes("project:Solar Public"));
  for (const t of ["project:Solar Secret", "project:Solar Banned", "project:Solar Elsewhere", "club:Solar Waiting", "commission:Solar hidden"]) assert.ok(!solar.includes(t), t);
  assert.ok(solar.includes("club:Solar Club") && solar.includes("commission:Solar map"));
  assert.equal(jump(me, "solar")[0].href.startsWith("/"), true);
  assert.ok(!titles(me, "solar").some((t) => t.endsWith(String(theirs)) || t.endsWith(String(taken))));
  assert.deepEqual(titles(me, "nikhil").filter((t) => t.startsWith("person:")), ["person:Nikhil Rao"]);
  assert.deepEqual(titles(me, "rust"), ["person:Nikhil Rao"], "skills are searched");
  assert.deepEqual(titles(me, "kotlin"), [], "someone anonymous is not found by their skills");
  assert.deepEqual(titles(me, "mechanical"), [], "or their branch");
  assert.deepEqual(titles(me, "anon 482"), ["person:Anon 48213097"]);
  assert.deepEqual(titles(me, "%"), [], "a % is not a wildcard");
  const { postIdea, voteIdea } = await import("../lib/ideas");
  const idea = postIdea(mate, "Solar kettle for the hostel", "", "") as { id: number };
  voteIdea(me, idea.id, true);
  voteIdea(gone, idea.id, true);
  assert.equal(jump(me, "kettle")[0].sub, "Idea · 2 want this", "counted as on the board: who posted it and who wants it, without deleted people");
  assert.deepEqual(jump(me, "").filter((h) => h.kind === "project").map((h) => h.title), ["Solar Tracker"], "with nothing typed: your own projects");
  assert.ok(!titles(me, "admin").includes("page:Admin"));
  assert.ok(titles(admin, "admin").includes("page:Admin"));
  assert.equal(jump(me, "settings")[0].href, "/settings");
  assert.equal(jump(me, "profile")[0].href, `/u/${me.id}`);
  const out = jump(null, "solar settings work");
  assert.deepEqual(out, [], "signed out, nothing matches both");
  assert.deepEqual(jump(null, "colleges").map((h) => h.href), ["/colleges"]);
  assert.deepEqual(jump(null, "ideas"), [], "members' pages are not offered to someone signed out");
  assert.ok(jump(null, "").every((h) => h.kind === "page" && ["/work", "/people", "/colleges", "/rules"].includes(h.href)), "signed out: only public pages");
  void open;
});

test("palette: the action is rate limited per person", async () => {
  const { user, as } = await setup();
  const { jumpSearch } = await import("../app/jump-actions");
  as(user());
  for (let k = 0; k < 120; k++) await jumpSearch("work");
  assert.deepEqual(await jumpSearch("work"), []);
});
