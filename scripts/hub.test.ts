/* Phase 1: the Messages hub, its unread counts, project alert settings and the live digest. Run with: npm test.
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
  const a = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('Attend','x',1,1,?)", now() - 100).lastInsertRowid);
  const b = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('BusPing','x',2,1,?)", now() - 50).lastInsertRowid);
  const quiet = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('Quiet','x',1,1,?)", now() - 10).lastInsertRowid);
  const old = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('Old','x',3,1,?)", now() - 500).lastInsertRowid);
  run("INSERT INTO members (project_id, user_id, role) VALUES (?,1,'Lead'),(?,2,'Backend'),(?,3,'Design')", a, a, a);
  run("INSERT INTO members (project_id, user_id, role) VALUES (?,2,'Lead'),(?,1,'App')", b, b);
  run("INSERT INTO members (project_id, user_id, role) VALUES (?,1,'Lead')", quiet);
  run("INSERT INTO members (project_id, user_id, role, status) VALUES (?,3,'Lead','active'),(?,1,'Member','left')", old, old);
  return { a, b, quiet, old };
}

test("hub rows: every project the person is on, even with no messages, and their direct chats, newest first", async () => {
  const { a, b, quiet, old } = await setup();
  const { run, now, get } = await import("../lib/db");
  const { hubRows } = await import("../lib/hub");
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,2,'API is up',?)", a, now() - 30);
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,3,'old team chatter',?)", old, now() - 5);
  run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (4,1,'are you free?',?)", now() - 20);
  run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (5,1,'from another college',?)", now() - 1);
  const rows = hubRows(get("SELECT * FROM users WHERE id=1"));
  assert.deepEqual(rows.map((r) => r.key), [`p${quiet}`, `d4`, `p${a}`, `p${b}`], "Quiet (newest, no messages), Sneha's chat, Attend, BusPing");
  assert.ok(!rows.some((r) => r.key === `p${old}`), "a project she left is not in her list");
  assert.ok(!rows.some((r) => r.key === "d5"), "nor a conversation with someone at another college");
  const attend = rows.find((r) => r.key === `p${a}`)!;
  assert.deepEqual([attend.name, attend.last?.text, attend.unread, attend.href], ["Attend", "Arjun: API is up", 1, `/messages/p/${a}`]);
  assert.equal(rows.find((r) => r.key === `p${quiet}`)!.last, null);
  assert.equal(rows.find((r) => r.key === "d4")!.unread, 1);
});

test("unread counts: direct and project messages together, and a muted project counts only mentions", async () => {
  const { a, b } = await setup();
  const { run, now } = await import("../lib/db");
  const { unreadTotals, setMute, muteOf, alertable } = await import("../lib/hub");
  const { markTeamRead } = await import("../lib/teamchat");
  const msg = (pid: number, from: number, text: string) => Number(run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,?,?,?)", pid, from, text, now()).lastInsertRowid);
  msg(a, 2, "one"); msg(a, 3, "two"); msg(a, 1, "my own");
  const m = msg(b, 2, "@Riya can you look?");
  run("INSERT INTO team_mentions (message_id, project_id, user_id) VALUES (?,?,1)", m, b);
  msg(b, 2, "no mention here");
  run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (4,1,'hi',?)", now());
  assert.deepEqual(unreadTotals(1), { messages: 2 + 2 + 1, inbox: 0 }, "two on Attend (not her own), two on BusPing, one direct");
  assert.equal(setMute(b, 1, "mentions"), "mentions");
  assert.equal(muteOf(b, 1), "mentions");
  assert.equal(unreadTotals(1).messages, 2 + 1 + 1, "muted BusPing counts only the message that mentions her");
  setMute(b, 1, "none");
  assert.equal(unreadTotals(1).messages, 4, "on Nothing, a mention still counts on the badge");
  assert.equal(setMute(b, 1, "<script>"), "all", "an unknown setting falls back to every message");
  markTeamRead(a, 1);
  assert.equal(unreadTotals(1).messages, 2 + 1);
  // Alerts follow the same setting: everyone on "all", mentioned people on "mentions", nobody on "none".
  setMute(a, 2, "mentions"); setMute(a, 3, "none");
  assert.deepEqual(alertable(a, [1, 2, 3]), [1]);
  assert.deepEqual(alertable(a, [1, 2, 3], [2, 3]), [1, 2]);
});

test("live digest: changes when something the person can see changes, and only then", async () => {
  const { a, old } = await setup();
  const { run, now } = await import("../lib/db");
  const { digestFor, publish, subscribe } = await import("../lib/realtime");
  const { taskAdd } = await import("../lib/teamspace");
  const d0 = digestFor(1);
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,3,'not for Riya any more',?)", old, now());
  assert.deepEqual(digestFor(1), d0, "a project she left does not move her digest");
  run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (2,3,'not hers',?)", now());
  assert.deepEqual(digestFor(1), d0, "nor someone else's conversation");
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,2,'hello',?)", a, now());
  const d1 = digestFor(1);
  assert.ok(d1.team > d0.team && d1.unread.messages === d0.unread.messages + 1, "a teammate's message moves it, and the count");
  taskAdd(a, 2, "Write the API");
  assert.ok(digestFor(1).tasks > d1.tasks, "a task change moves it");
  run("UPDATE members SET status='left' WHERE project_id=? AND user_id=1", a);
  assert.notEqual(digestFor(1).teams, d1.teams, "leaving a team moves it");
  // The bus reaches the person's open streams at once.
  const got: string[] = [];
  const off = subscribe(1, (e) => got.push(e.type));
  publish([1, 1, 2]);
  publish([2]);
  off();
  publish([1]);
  assert.deepEqual(got, ["digest"], "once per change, only for her, and nothing after she unsubscribes");
});

test("mentions list: only from projects the person is on now, never their own messages", async () => {
  const { a, old } = await setup();
  const { run, now, get } = await import("../lib/db");
  const { mentionsOf } = await import("../lib/hub");
  const m1 = Number(run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,2,'@Riya demo at 5',?)", a, now()).lastInsertRowid);
  const m2 = Number(run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,3,'@Riya from the old team',?)", old, now()).lastInsertRowid);
  run("INSERT INTO team_mentions (message_id, project_id, user_id) VALUES (?,?,1),(?,?,1)", m1, a, m2, old);
  const list = mentionsOf(get("SELECT * FROM users WHERE id=1"));
  assert.deepEqual(list.map((m) => [m.id, m.from, m.projectName, m.unread]), [[m1, "Arjun Mane", "Attend", true]]);
});

test("mark all read: every project chat and direct message to the person, and nothing of anyone else's", async () => {
  const { a, b, old } = await setup();
  const { run, now, get } = await import("../lib/db");
  const { markAllRead, unreadTotals } = await import("../lib/hub");
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,2,'API is up',?),(?,2,'hey @[1]',?)", a, now(), b, now());
  run("INSERT INTO team_messages (project_id, user_id, text, created_at) VALUES (?,3,'old team chatter',?)", old, now());
  run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (4,1,'are you free?',?),(2,1,'call?',?),(1,4,'mine',?),(4,2,'to Arjun',?)", now(), now(), now(), now());
  run("INSERT INTO blocks (user_id, blocked_id) VALUES (1,3)");
  run("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (3,1,'from someone she blocked',?)", now());
  assert.ok(unreadTotals(1).messages > 0);

  const r = markAllRead(1);
  assert.deepEqual([...r.projects].sort(), [a, b].sort(), "only her current projects");
  assert.deepEqual([...r.senders].sort(), [2, 4], "the people whose messages are now seen");
  assert.equal(unreadTotals(1).messages, 0, "nothing unread left");
  assert.equal(get("SELECT seen FROM messages WHERE text='to Arjun'").seen, 0, "Arjun's messages are his");
  assert.equal(get("SELECT seen FROM messages WHERE text='mine'").seen, 0, "her own sent message is not marked seen for Sneha");
  assert.equal(get("SELECT seen FROM messages WHERE text='from someone she blocked'").seen, 0, "no Seen for someone she blocked");
  assert.equal(get("SELECT COUNT(*) n FROM team_reads WHERE user_id=1 AND project_id=?", old).n, 0, "not a project she left");
  assert.deepEqual(markAllRead(1), { projects: [], senders: [] }, "again: nothing to do");
});
