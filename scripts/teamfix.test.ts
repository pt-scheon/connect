/* The bugs found at handoff (PROMPT.md, "Fix these first"), each reproduced and now held fixed. Run with: npm test.
   Throwaway database, invented people only. */
import "./throwaway-db";
import { test } from "node:test";
import assert from "node:assert/strict";

async function setup() {
  const { run, now, TABLES } = await import("../lib/db");
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  run("INSERT INTO colleges (id, slug, name, domains, created_at) VALUES (1,'demo','Demo College','college.example',?),(2,'other','Other College','other.example',?)", now(), now());
  for (const [id, name, college] of [[1, "Riya Patil", 1], [2, "Arjun Mane", 1], [3, "Kabir Shaikh", 1], [4, "Sneha Jadhav", 1], [5, "Om Rao", 2]] as const)
    run("INSERT INTO users (id, sub, name, verified, onboarded, college_id, created_at) VALUES (?,?,?,1,1,?,?)", id, `t:${id}`, name, college, now());
  const pid = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('Attend','x',1,1,?)", now()).lastInsertRowid);
  run("INSERT INTO members (project_id, user_id, role) VALUES (?,1,'Lead'),(?,2,'Backend'),(?,3,'Design')", pid, pid, pid);
  return pid;
}

test("names: lines about a person show the name they have now, never an old one", async () => {
  const pid = await setup();
  const { get, run } = await import("../lib/db");
  const { systemLine, teamMessages } = await import("../lib/teamchat");
  const { notify, inboxRows, logUpdate, updateLines } = await import("../lib/notify");
  const { setAnonymous } = await import("../lib/identity");
  const { forgetNameInLines } = await import("../lib/actors");
  const { all } = await import("../lib/db");
  const timeline = () => updateLines(all("SELECT up.*, u.name uname, u.deleted udeleted FROM updates up LEFT JOIN users u ON u.id=up.user_id WHERE up.project_id=?", pid))[0].text;

  systemLine(pid, "joined the team as Design", 3);
  notify(1, "sent you a message", "/messages/3", 3);
  logUpdate(pid, 3, "joined as Design", "event", true);
  assert.equal(teamMessages(pid, 1).at(-1)?.text, "Kabir Shaikh joined the team as Design");
  assert.equal(inboxRows(1)[0].text, "Kabir Shaikh sent you a message");
  assert.equal(timeline(), "Kabir Shaikh joined as Design");
  for (const [table, col] of [["team_messages", "text"], ["notifications", "text"], ["updates", "text"]])
    assert.ok(!all(`SELECT ${col} t FROM ${table}`).some((r) => String(r.t).includes("Kabir")), `${table} stores no name`);

  setAnonymous(get("SELECT * FROM users WHERE id=3"), true);
  const alias = get("SELECT name FROM users WHERE id=3").name as string;
  assert.match(alias, /^Anon \d{8,9}$/);
  assert.equal(teamMessages(pid, 1).at(-1)?.text, `${alias} joined the team as Design`, "anonymous: the alias everywhere");
  assert.equal(inboxRows(1)[0].text, `${alias} sent you a message`);
  assert.equal(timeline(), `${alias} joined as Design`);

  // Account deletion, as deleteAccount does it: lines first, then the name.
  const me = get("SELECT * FROM users WHERE id=3");
  forgetNameInLines(me, run);
  run("UPDATE users SET name='Deleted user', real_name=NULL, alias=NULL, anon=0, deleted=1 WHERE id=3");
  assert.equal(teamMessages(pid, 1).at(-1)?.text, "Deleted user joined the team as Design");
  assert.equal(inboxRows(1)[0].text, "Deleted user sent you a message");
  assert.equal(timeline(), "Deleted user joined as Design");
});

test("names: rows stored the old way are matched to their person once, and old text is never rewritten", async () => {
  const pid = await setup();
  const { db, get, all, run } = await import("../lib/db");
  const { backfillActors, BACKFILL } = await import("../lib/backfill");
  const { teamMessages } = await import("../lib/teamchat");
  const { inboxRows, updateLines } = await import("../lib/notify");
  const { setAnonymous } = await import("../lib/identity");
  // As the code wrote them before.
  run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'Kabir Shaikh joined the team as Design','system',1)", pid);
  run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'Arjun Mane pinned a message','system',2)", pid);
  run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'Team video call ended · 3:10','system',3)", pid);
  run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'Meera Gone left the team','system',4)", pid); // an account deleted long ago
  run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'A teammate was removed by the team','system',5)", pid);
  run("INSERT INTO notifications (user_id, text, href, created_at) VALUES (1,'Kabir Shaikh sent you a photo','/messages/3',1)");
  run("INSERT INTO notifications (user_id, text, href, created_at) VALUES (1,'Missed video call from Kabir Shaikh','/messages/3',2)");
  run("INSERT INTO notifications (user_id, text, href, created_at) VALUES (1,'Arjun Mane vouched for you','/u/1',3)");
  run("INSERT INTO notifications (user_id, text, href, created_at) VALUES (1,'Attend shipped with a pot of 100. Split the credit between your teammates.','/projects/1',4)");
  run("INSERT INTO updates (project_id, user_id, kind, text, created_at) VALUES (?,3,'event','Kabir Shaikh joined as Design',1)", pid);
  run("INSERT INTO updates (project_id, user_id, kind, text, created_at) VALUES (?,1,'event','Shipped with a pot of 100',2)", pid);
  const before = all("SELECT id, text FROM team_messages ORDER BY id").concat(all("SELECT id, text FROM notifications ORDER BY id"), all("SELECT id, text FROM updates ORDER BY id"));

  run("DELETE FROM migrations WHERE name=?", BACKFILL);
  backfillActors(db);
  const after = all("SELECT id, text FROM team_messages ORDER BY id").concat(all("SELECT id, text FROM notifications ORDER BY id"), all("SELECT id, text FROM updates ORDER BY id"));
  assert.deepEqual(after, before, "the stored text is left exactly as it was");
  const line = (t: string) => get("SELECT actor_id, body FROM team_messages WHERE text=?", t);
  assert.deepEqual(line("Kabir Shaikh joined the team as Design"), { actor_id: 3, body: "joined the team as Design" });
  assert.deepEqual(line("Arjun Mane pinned a message"), { actor_id: 2, body: "pinned a message" });
  assert.deepEqual(line("Team video call ended · 3:10"), { actor_id: null, body: null }, "lines about nobody stay as they are");
  assert.deepEqual(line("Meera Gone left the team"), { actor_id: null, body: "left the team" }, "a name that matches nobody now becomes Someone");
  assert.deepEqual(get("SELECT actor_id, body FROM notifications WHERE text LIKE 'Missed%'"), { actor_id: 3, body: "called you (missed video call)" });
  assert.deepEqual(get("SELECT actor_id, body FROM notifications WHERE text LIKE '%vouched%'"), { actor_id: 2, body: "vouched for you" });
  assert.equal(get("SELECT body FROM notifications WHERE text LIKE 'Attend shipped%'").body, null);
  assert.equal(get("SELECT body FROM updates WHERE text='Kabir Shaikh joined as Design'").body, "joined as Design");
  assert.equal(get("SELECT body FROM updates WHERE text LIKE 'Shipped%'").body, null);

  setAnonymous(get("SELECT * FROM users WHERE id=3"), true);
  const alias = get("SELECT name FROM users WHERE id=3").name as string;
  const texts = teamMessages(pid, 1).map((m) => m.text);
  assert.ok(texts.includes(`${alias} joined the team as Design`));
  assert.ok(texts.includes("Someone left the team"));
  assert.ok(!texts.some((t) => t.includes("Kabir")), "no old name in the chat");
  assert.ok(!inboxRows(1).some((n) => String(n.text).includes("Kabir")), "no old name in the inbox");
  assert.ok(inboxRows(1).some((n) => n.text === `${alias} called you (missed video call)`));
  assert.ok(!updateLines(all("SELECT up.*, u.name uname, u.deleted udeleted FROM updates up LEFT JOIN users u ON u.id=up.user_id")).some((x) => String(x.text).includes("Kabir")));

  // A line in a shape the upgrade does not know still hides the real name of someone anonymous.
  run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'Kabir Shaikh did something new','system',9)", pid);
  assert.equal(teamMessages(pid, 1).at(-1)?.text, `${alias} did something new`);
  assert.ok(get("SELECT 1 FROM migrations WHERE name=?", BACKFILL), "it runs once");
});

test("chat paging: a tab that fell far behind gets every message, in order, with no gaps", async () => {
  const pid = await setup();
  const { run, now } = await import("../lib/db");
  const { teamPage, markTeamRead, unreadTeam } = await import("../lib/teamchat");
  const seen = Number(run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,2,'last one Riya saw',?)", pid, now()).lastInsertRowid);
  const ids: number[] = [];
  for (let i = 1; i <= 450; i++) ids.push(Number(run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,2,?,?)", pid, `m${i}`, now()).lastInsertRowid));
  // Polling: page after page from the last one shown.
  const got: number[] = [];
  let cursor = seen, more = true, pages = 0;
  while (more) {
    const p = teamPage(pid, 1, { after: cursor, limit: 200 });
    got.push(...p.messages.map((m) => m.id));
    if (p.messages.length) { cursor = p.messages.at(-1)!.id; markTeamRead(pid, 1, cursor); }
    more = p.more; pages++;
    if (pages === 1) assert.equal(unreadTeam(pid, 1), 250, "read only up to what was sent back");
  }
  assert.equal(pages, 3);
  assert.deepEqual(got, ids, "all 450, in order, none skipped or repeated");
  assert.equal(unreadTeam(pid, 1), 0);

  // Older history, page by page, back to the first message.
  const first = teamPage(pid, 1, { limit: 100 });
  assert.equal(first.messages.length, 100);
  assert.ok(first.older);
  const back: number[] = [...first.messages.map((m) => m.id)];
  let older: boolean = first.older;
  while (older) {
    const p = teamPage(pid, 1, { before: back[0], limit: 100 });
    back.unshift(...p.messages.map((m) => m.id));
    older = p.older;
  }
  assert.deepEqual(back, [seen, ...ids], "loading earlier reaches the start with nothing missing");
  markTeamRead(pid, 1, seen);
  assert.equal(unreadTeam(pid, 1), 0, "the read position never moves back");
});

test("direct messages page forward without gaps too", async () => {
  await setup();
  const { run, now } = await import("../lib/db");
  const { dmPage } = await import("../lib/chat");
  const seen = Number(run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (2,1,'hi',?)", now()).lastInsertRowid);
  const ids: number[] = [];
  for (let i = 0; i < 230; i++) ids.push(Number(run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (?,?,?,?)", i % 2 ? 1 : 2, i % 2 ? 2 : 1, `d${i}`, now()).lastInsertRowid));
  run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (3,1,'not in this chat',?)", now());
  const a = dmPage(1, 2, { after: seen, limit: 200 });
  const b = dmPage(1, 2, { after: a.messages.at(-1)!.id, limit: 200 });
  assert.ok(a.more && !b.more);
  assert.deepEqual([...a.messages, ...b.messages].map((m) => m.id), ids);
  const newest = dmPage(1, 2, { limit: 50 });
  assert.ok(newest.older);
  assert.equal(dmPage(1, 2, { before: newest.messages[0].id, limit: 500 }).messages.length, 231 - 50);
});

test("export: the person's own team messages, tasks, pages and calls, and nobody else's words", async () => {
  const pid = await setup();
  const { run, now, get } = await import("../lib/db");
  const { exportData } = await import("../lib/export");
  const { taskAdd, taskUpdate, noteCreate, noteSave, noteGet, joinCall, leaveCall } = await import("../lib/teamspace");
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,2,'my plan for the API',?)", pid, now());
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,3,'Kabir private thought',?)", pid, now());
  run("INSERT INTO team_reads (project_id, user_id, last_id) VALUES (?,2,2)", pid);
  const mineTask = taskAdd(pid, 2, "Write the API") as number;
  const given = taskAdd(pid, 1, "Review the deck") as number;
  taskUpdate(pid, given, { assignee: 2, due: "2026-12-01" });
  taskAdd(pid, 3, "Kabir's own task");
  const solo = noteCreate(pid, 2, "blank") as number;
  noteSave(pid, solo, 2, { title: "My notes", blocks: [{ type: "p", text: "only I wrote this" }] }, noteGet(pid, solo)!.version);
  const shared = noteCreate(pid, 2, "blank") as number;
  noteSave(pid, shared, 3, { title: "Plan", blocks: [{ type: "p", text: "Kabir wrote this line" }] }, noteGet(pid, shared)!.version);
  const call = joinCall(pid, { id: 2, name: "Arjun Mane" }, "dev-arjun-01", false) as { call: number };
  leaveCall(call.call, 2, "dev-arjun-01");

  const x = exportData(get("SELECT * FROM users WHERE id=2"));
  const json = JSON.stringify(x);
  assert.deepEqual(x.team_chat_messages_written.map((m) => m.text), ["my plan for the API"]);
  assert.ok(!json.includes("Kabir private thought"), "a teammate's message is not in my export");
  assert.ok(!json.includes("Kabir's own task"));
  assert.deepEqual(x.team_tasks_made_or_assigned.map((t) => [t.id, t.made_by_you, t.assigned_to_you, t.due]), [[mineTask, true, false, null], [given, false, true, "2026-12-01"]]);
  const pageMine = x.team_note_pages.find((n) => n.id === solo)!, pageShared = x.team_note_pages.find((n) => n.id === shared)!;
  assert.match(JSON.stringify(pageMine.blocks), /only I wrote this/);
  assert.equal(pageShared.blocks, null, "a page a teammate also wrote in keeps its words out");
  assert.ok(!json.includes("Kabir wrote this line"));
  assert.equal(x.team_calls_started.length, 1);
  assert.equal(x.team_calls_joined.length, 1);
  assert.deepEqual(x.team_chat_read_up_to, [{ project_id: pid, last_id: 2 }]);
});

test("task edits: rate-limited, versioned, history kept, and deleting goes to a 30-day trash", async () => {
  const pid = await setup();
  const { run, now, get } = await import("../lib/db");
  const { taskAdd, taskEdit, taskList, taskDelete, taskRestore, taskTrash, TASK_EDITS } = await import("../lib/teamspace");
  const a = taskAdd(pid, 1, "Login page") as number;
  const v = taskList(pid)[0].version;
  // Arjun and Kabir both opened it at version v.
  const r1 = taskEdit(pid, a, 2, { title: "Login page with OTP" }, v);
  assert.ok("task" in r1 && r1.task.version === v + 1);
  const r2 = taskEdit(pid, a, 3, { title: "Login page (Figma)" }, v);
  assert.ok("conflict" in r2, "Kabir's change of the same field from an older version is not saved silently");
  if ("conflict" in r2) assert.equal(r2.conflict.title, "Login page with OTP", "and he is shown what it says now");
  assert.equal(taskList(pid)[0].title, "Login page with OTP");
  const r3 = taskEdit(pid, a, 3, { assignee: 3 }, v);
  assert.ok("task" in r3, "a change to a different field still lands");
  assert.equal(taskList(pid)[0].assignee?.id, 3);
  assert.equal(taskList(pid)[0].title, "Login page with OTP");
  const forced = taskEdit(pid, a, 3, { title: "Login page (Figma)" }, taskList(pid)[0].version);
  assert.ok("task" in forced, "choosing to keep his, from the version he was shown, saves it");
  assert.deepEqual(
    (await import("../lib/db")).all("SELECT field, user_id FROM team_task_events WHERE task_id=? ORDER BY id", a).map((e) => `${e.field}:${e.user_id}`),
    ["created:1", "title:2", "assignee:3", "title:3"], "every change is in the task's history, with who made it");

  // Rate limit: a person can make TASK_EDITS.max changes in ten minutes.
  let refused = 0;
  for (let i = 0; i < TASK_EDITS.max + 5; i++) if ("error" in taskEdit(pid, a, 4, { title: `t${i}` })) refused++;
  assert.equal(refused, 5);

  // Deleting goes to the trash, Undo brings it back, and after 30 days it is gone for good.
  assert.ok(taskDelete(pid, a, 2));
  assert.equal(taskList(pid).length, 0);
  assert.deepEqual(taskTrash(pid).map((t) => [t.id, t.deleted_by]), [[a, "Arjun Mane"]]);
  assert.ok("error" in taskEdit(pid, a, 2, { title: "x" }), "a task in the trash cannot be edited");
  assert.ok(taskRestore(pid, a, 2));
  assert.equal(taskList(pid).length, 1);
  taskDelete(pid, a, 2);
  run("UPDATE team_tasks SET deleted_at=? WHERE id=?", now() - 31 * 86400, a);
  taskList(pid);
  assert.equal(get("SELECT COUNT(*) n FROM team_tasks WHERE id=?", a).n, 0);
  assert.equal(get("SELECT COUNT(*) n FROM team_task_events WHERE task_id=?", a).n, 0);
});

test("dates: only real days, and a bad one is refused instead of clearing the due date", async () => {
  const pid = await setup();
  const { dayFromDate, dateFromDay, taskAdd, taskEdit, taskList } = await import("../lib/teamspace");
  for (const bad of ["2026-02-31", "2026-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "1999-12-31", "25/11/2026", "2026-1-5", "", null, undefined, "2026-11-25T00:00"])
    assert.equal(dayFromDate(bad), null, String(bad));
  assert.equal(dateFromDay(dayFromDate("2028-02-29")), "2028-02-29", "a leap day is real in a leap year");
  assert.equal(dateFromDay(dayFromDate("2026-12-31")), "2026-12-31");
  const t = taskAdd(pid, 1, "Demo video") as number;
  assert.ok("task" in taskEdit(pid, t, 1, { due: "2026-11-25" }));
  const r = taskEdit(pid, t, 1, { due: "2026-02-31" });
  assert.ok("error" in r && /real day/.test(r.error));
  assert.ok("error" in taskEdit(pid, t, 1, { due: "25/11/2026" }));
  assert.equal(taskList(pid)[0].due, "2026-11-25", "the due date is untouched");
  assert.ok("task" in taskEdit(pid, t, 1, { due: null }));
  assert.equal(taskList(pid)[0].due, null, "clearing on purpose still works");
});

test("removed from the team: no files, out of the call at once, and no more alerts", async () => {
  const pid = await setup();
  const { run, now, get, all } = await import("../lib/db");
  const { fileFor } = await import("../lib/fileaccess");
  const { teamRecipients } = await import("../lib/teamchat");
  const { joinCall, inCall, callPeople, dropFromCall, callStatus } = await import("../lib/teamspace");
  const u = (id: number) => get("SELECT * FROM users WHERE id=?", id);
  run("INSERT INTO team_messages (project_id, user_id, text, kind, file_key, file_name, file_type, file_size, created_at) VALUES (?,2,'','image','AAAAAAAAAAAAAAAAAAAAAAAA','a.png','image/png',10,?)", pid, now());
  run("INSERT INTO messages (from_id, to_id, text, kind, file_key, file_name, file_type, file_size, created_at) VALUES (1,2,'','file','BBBBBBBBBBBBBBBBBBBBBBBB','b.pdf','application/pdf',10,?)", now());
  assert.ok(fileFor("AAAAAAAAAAAAAAAAAAAAAAAA", u(3)), "a teammate opens the team's photo");
  assert.equal(fileFor("AAAAAAAAAAAAAAAAAAAAAAAA", u(4)), null, "a classmate does not");
  run("UPDATE users SET admin=1 WHERE id=4");
  assert.equal(fileFor("AAAAAAAAAAAAAAAAAAAAAAAA", u(4)), null, "neither does an admin of the college");
  assert.equal(fileFor("AAAAAAAAAAAAAAAAAAAAAAAA", u(5)), null, "nor someone at another college");
  assert.equal(fileFor("BBBBBBBBBBBBBBBBBBBBBBBB", u(3)), null, "a direct message's file is only for its two people");
  assert.ok(fileFor("BBBBBBBBBBBBBBBBBBBBBBBB", u(2)));
  assert.equal(fileFor("AAAAAAAAAAAAAAAAAAAAAAAA", null), null, "a guest gets nothing");

  const c = (joinCall(pid, { id: 3, name: "Kabir Shaikh" }, "dev-kabir-01", true) as { call: number }).call;
  joinCall(pid, { id: 1, name: "Riya Patil" }, "dev-riya-001", true);
  assert.ok(inCall(c, 3, "dev-kabir-01"));
  assert.deepEqual(teamRecipients(pid, 2).sort(), [1, 3]);

  // Voted off the team mid-call.
  run("UPDATE members SET status='left', left_at=? WHERE project_id=? AND user_id=3", now(), pid);
  assert.equal(inCall(c, 3, "dev-kabir-01"), false, "out of the call at once, even before anything else runs");
  assert.deepEqual(callPeople(c).map((p) => p.user), [1], "and nobody sees him in it");
  assert.equal(fileFor("AAAAAAAAAAAAAAAAAAAAAAAA", u(3)), null, "the team's files are closed to him");
  assert.deepEqual(teamRecipients(pid, 2), [1], "push alerts and inbox notes go to the team as it is now");
  dropFromCall(pid, 3);
  assert.ok(get("SELECT 1 FROM team_signals WHERE to_id=3 AND to_device='dev-kabir-01' AND type='removed'"), "his tab is told why");
  assert.ok(get("SELECT 1 FROM team_signals WHERE to_id=1 AND type='left' AND from_id=3"), "Riya's browser closes its connection to him");
  assert.equal(callStatus(pid)?.people.map((p) => p.id).join(), "1");
  assert.equal(all("SELECT * FROM team_call_people WHERE user_id=3 AND left_at IS NULL").length, 0);
});

test("permissions: only the current team gets into a team space, whoever else asks", async () => {
  const pid = await setup();
  const { run, now, get } = await import("../lib/db");
  const { teamAccess } = await import("../lib/teamchat");
  const { fileFor } = await import("../lib/fileaccess");
  // Riya leads, Arjun is on the team, Kabir was on it, Sneha is a classmate, plus an admin, someone at another college,
  // someone unverified, and a guest.
  run("UPDATE members SET status='left', left_at=? WHERE project_id=? AND user_id=3", now(), pid);
  run("INSERT INTO users (id, sub, name, verified, onboarded, college_id, admin, created_at) VALUES (6,'t:6','Tara Admin',1,1,1,1,?)", now());
  run("INSERT INTO users (id, sub, name, verified, onboarded, college_id, created_at) VALUES (7,'t:7','Nikhil Unverified',0,1,1,?)", now());
  run("INSERT INTO team_messages (project_id, user_id, text, kind, file_key, file_name, file_type, file_size, created_at) VALUES (?,2,'','image','DDDDDDDDDDDDDDDDDDDDDDDD','d.png','image/png',10,?)", pid, now());
  const who: [string, number | null, boolean][] = [
    ["lead", 1, true], ["teammate", 2, true], ["former member", 3, false], ["classmate", 4, false], ["admin", 6, false],
    ["other college", 5, false], ["unverified", 7, false], ["guest", null, false],
  ];
  for (const [label, id, allowed] of who) {
    const me = id ? get("SELECT * FROM users WHERE id=?", id) : null;
    assert.equal(!!teamAccess(me, pid), allowed, `${label}: team space`);
    assert.equal(!!teamAccess(me, String(pid)), allowed, `${label}: the id as the browser sends it`);
    assert.equal(!!fileFor("DDDDDDDDDDDDDDDDDDDDDDDD", me), allowed, `${label}: the team's files`);
  }
  // A teammate cannot reach another college's project by guessing its id, even one with the same team member ids.
  const far = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('Far','x',5,2,?)", now()).lastInsertRowid);
  run("INSERT INTO members (project_id, user_id, role) VALUES (?,5,'Lead'),(?,2,'Ghost')", far, far);
  assert.equal(teamAccess(get("SELECT * FROM users WHERE id=2"), far), null, "a membership row at another college does not open it");
  assert.equal(teamAccess(get("SELECT * FROM users WHERE id=2"), "8 OR 1=1"), null, "junk ids open nothing");
  run("UPDATE users SET suspended=1 WHERE id=2");
  assert.equal(teamAccess(get("SELECT * FROM users WHERE id=2"), pid), null, "a suspended account is out");
});
