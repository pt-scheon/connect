/* The upgrade from the database as it was handed over (scripts/fixtures/schema-2026-11-23.sql) to today's lib/db.ts.
   Builds an invented database in the old shape, copies it, opens the copy with today's code (which migrates it), and
   checks that every message, task, note, pin, inbox entry and timeline line is still there, unchanged, and still shown.
   MIGRATION_DB=<file> runs the same checks on a copy of another pre-change database (never a real one). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "connect-migrate-"));
const before = path.join(dir, "before.db"), copy = path.join(dir, "copy.db");
const TABLES = ["team_messages", "team_reads", "team_pins", "team_notes", "team_tasks", "notifications", "updates", "messages", "members", "projects", "users"];

function buildOld(file: string) {
  const d = new Database(file);
  d.exec(fs.readFileSync(path.join(__dirname, "fixtures", "schema-2026-11-23.sql"), "utf8"));
  const t = 1795000000;
  d.prepare("INSERT INTO colleges (id, slug, name, domains, status, created_at) VALUES (1,'demo-college','Demo College','college.example','active',?)").run(t);
  const people: [number, string][] = [[1, "Riya Patil"], [2, "Arjun Mane"], [3, "Kabir Shaikh"], [4, "Sneha Jadhav"]];
  for (const [id, name] of people)
    d.prepare("INSERT INTO users (id, sub, name, verified, onboarded, college_id, created_at) VALUES (?,?,?,1,1,1,?)").run(id, `seed:${id}`, name, t);
  d.prepare("INSERT INTO projects (id, name, pitch, lead_id, college_id, status, created_at) VALUES (8,'Robocon line follower','Line follower',1,1,'building',?)").run(t);
  d.prepare("INSERT INTO members (project_id, user_id, role, status) VALUES (8,1,'Lead','active'),(8,2,'Motor driver','active'),(8,3,'Sensor array','left'),(8,4,'CAD','active')").run();
  const msg = d.prepare("INSERT INTO team_messages (project_id, user_id, text, kind, file_key, file_name, file_type, file_size, file_w, file_h, created_at) VALUES (8,?,?,?,?,?,?,?,?,?,?)");
  msg.run(null, "Kabir Shaikh (fake) joined the team as Sensor array", "system", null, null, null, null, null, null, t + 1);
  msg.run(1, "Kickoff: motor driver first.", "text", null, null, null, null, null, null, t + 2);
  msg.run(2, "Pin map attached", "image", "CCCCCCCCCCCCCCCCCCCCCCCC", "pins.png", "image/png", 2048, 800, 600, t + 3);
  msg.run(null, "Riya Patil (fake) pinned a message", "system", null, null, null, null, null, null, t + 4);
  msg.run(null, "Arjun Mane (fake) started a team video call", "system", null, null, null, null, null, null, t + 5);
  msg.run(null, "Team video call ended · 4:02", "system", null, null, null, null, null, null, t + 6);
  msg.run(null, "Kabir Shaikh (fake) left the team", "system", null, null, null, null, null, null, t + 7);
  for (let i = 0; i < 300; i++) msg.run(i % 2 ? 1 : 2, `message ${i}`, "text", null, null, null, null, null, null, t + 10 + i);
  d.prepare("INSERT INTO team_reads (project_id, user_id, last_id) VALUES (8,1,3),(8,2,7)").run();
  d.prepare("INSERT INTO team_pins (project_id, message_id, by_id, created_at) VALUES (8,2,1,?),(8,3,2,?)").run(t + 8, t + 9);
  d.prepare("INSERT INTO team_notes (id, project_id, title, icon, blocks, important, version, created_by, updated_by, created_at, updated_at) VALUES (1,8,'Wiring','🔌',?,1,3,2,1,?,?)")
    .run(JSON.stringify([{ id: "a1b2c3", type: "h1", text: "Pins" }, { id: "d4e5f6", type: "todo", text: "Check sensor 4", checked: true }]), t, t + 50);
  d.prepare("INSERT INTO team_notes (id, project_id, title, icon, blocks, created_by, updated_by, created_at, updated_at, deleted_at) VALUES (2,8,'Old plan','',?,1,1,?,?,?)").run("[]", t, t, t + 60);
  const task = d.prepare("INSERT INTO team_tasks (id, project_id, title, status, assignee_id, due, position, created_by, created_at, updated_at, done_at) VALUES (?,8,?,?,?,?,?,1,?,?,?)");
  task.run(1, "Wire the L298N driver", "doing", 2, 20417, 1, t, t, null);
  task.run(2, "Calibrate the IR array", "todo", 4, null, 2, t, t, null);
  task.run(3, "Order spare IR sensors", "todo", null, 20420, 1.5, t, t, null);
  task.run(4, "Chassis CAD v1", "done", 4, null, 1, t, t, t + 30);
  task.run(5, "Old task of Kabir", "todo", 3, null, 3, t, t, null);
  const note = d.prepare("INSERT INTO notifications (user_id, text, href, seen, created_at) VALUES (?,?,?,?,?)");
  note.run(1, "Kabir Shaikh (fake) asked to join Robocon line follower as Sensor array", "/projects/8#requests", 1, t);
  note.run(2, "Riya Patil (fake) sent you a message", "/messages/1", 0, t + 1);
  note.run(1, "Missed voice call from Arjun Mane (fake)", "/messages/2", 0, t + 2);
  note.run(4, "You are on the Robocon line follower team as CAD", "/projects/8", 1, t + 3);
  const line = d.prepare("INSERT INTO updates (project_id, user_id, kind, text, created_at) VALUES (8,?,?,?,?)");
  line.run(1, "event", "Riya Patil (fake) posted the project", t);
  line.run(3, "event", "Kabir Shaikh (fake) joined as Sensor array", t + 1);
  line.run(1, "post", "Motor spins both ways now", t + 2);
  line.run(1, "event", "Milestone done: Motor driver works", t + 3);
  d.prepare("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (2,1,'Got the board from the lab.',?),(1,2,'Great.',?)").run(t, t + 1);
  d.close();
}

const rowsOf = (d: Database.Database, table: string, cols: string[]) => d.prepare(`SELECT ${cols.join(", ")} FROM ${table} ORDER BY rowid`).all();
const colsOf = (d: Database.Database, table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

test("a pre-change database upgrades in place with every message, task, note and pin intact", async () => {
  const source = process.env.MIGRATION_DB;
  if (source) fs.copyFileSync(source, before); else buildOld(before);
  // What was there, column by column, before the upgrade.
  const old = new Database(before, { readonly: true });
  const oldCols = Object.fromEntries(TABLES.map((t) => [t, colsOf(old, t)]));
  const snapshot = Object.fromEntries(TABLES.map((t) => [t, rowsOf(old, t, oldCols[t])]));
  old.close();
  fs.copyFileSync(before, copy);

  process.env.DATABASE_PATH = copy;
  const { db, all } = await import("../lib/db");
  // Every old column of every old row is exactly as it was: the upgrade only added.
  for (const t of TABLES) {
    assert.deepEqual(rowsOf(db, t, oldCols[t]), snapshot[t], `${t} unchanged`);
    for (const c of oldCols[t]) assert.ok(colsOf(db, t).includes(c), `${t}.${c} kept`);
  }
  for (const [t, c] of [["team_messages", "actor_id"], ["team_messages", "body"], ["notifications", "actor_id"], ["team_tasks", "version"], ["team_tasks", "deleted_at"], ["team_notes", "editors"]])
    assert.ok(colsOf(db, t).includes(c), `${t}.${c} added`);
  assert.ok(all("SELECT 1 FROM migrations WHERE name='actors-v1'").length, "the one-time upgrade ran");
  // The source file was never touched.
  const again = new Database(before, { readonly: true });
  assert.ok(!colsOf(again, "team_messages").includes("actor_id"), "only the copy was upgraded");
  again.close();

  if (source) return; // The rest checks the invented rows built above.
  const { teamPage } = await import("../lib/teamchat");
  const { taskList, noteList, noteGet, trashList, pins } = await import("../lib/teamspace");
  const { inboxRows, updateLines } = await import("../lib/notify");
  // The newest page, then "load earlier" until the start, as the chat does.
  const shown = (() => {
    let p = teamPage(8, 1, { limit: 200 });
    const out = p.messages;
    while (p.older) { p = teamPage(8, 1, { before: out[0].id, limit: 200 }); out.unshift(...p.messages); }
    return out.map((m) => m.text);
  })();
  assert.equal(shown.length, 307, "all 307 messages are still shown");
  assert.deepEqual(shown.slice(0, 7), [
    "Kabir Shaikh (fake) joined the team as Sensor array", "Kickoff: motor driver first.", "Pin map attached", "Riya Patil (fake) pinned a message",
    "Arjun Mane (fake) started a team video call", "Team video call ended · 4:02", "Kabir Shaikh (fake) left the team",
  ], "and read the same as before");
  assert.deepEqual(all("SELECT id, actor_id FROM team_messages WHERE kind='system' ORDER BY id").map((r) => r.actor_id), [3, 1, 2, null, 3], "old lines now carry their person's id");
  assert.deepEqual(pins(8).map((p) => [p.id, p.from, p.by]), [[3, "Arjun Mane (fake)", "Arjun Mane (fake)"], [2, "Riya Patil (fake)", "Riya Patil (fake)"]]);
  assert.deepEqual(taskList(8).map((t) => [t.id, t.status, t.due, t.version]), [[3, "todo", "2025-11-28", 1], [2, "todo", null, 1], [5, "todo", null, 1], [1, "doing", "2025-11-25", 1], [4, "done", null, 1]], "same tasks, same order, same dates");
  assert.deepEqual(noteList(8).map((n) => n.title), ["Wiring"]);
  assert.deepEqual(noteGet(8, 1)!.blocks.map((b) => b.text), ["Pins", "Check sensor 4"]);
  assert.deepEqual(trashList(8).map((n) => n.title), ["Old plan"]);
  assert.deepEqual(inboxRows(1).map((n) => n.text), ["Arjun Mane (fake) called you (missed voice call)", "Kabir Shaikh (fake) asked to join Robocon line follower as Sensor array"]);
  assert.deepEqual(inboxRows(4).map((n) => n.text), ["You are on the Robocon line follower team as CAD"]);
  assert.deepEqual(updateLines(all("SELECT up.*, u.name uname, u.deleted udeleted FROM updates up LEFT JOIN users u ON u.id=up.user_id ORDER BY up.id")).map((x) => x.text),
    ["Riya Patil (fake) posted the project", "Kabir Shaikh (fake) joined as Sensor array", "Motor spins both ways now", "Milestone done: Motor driver works"]);
});
