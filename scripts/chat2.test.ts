/* Phase 2: the project chat. Mentions stored as ids, replies, reactions, edits and deletions, retries without
   duplicates, changes for open chats, search, blocking, reporting to admins, files, cards, and account deletion.
   Run with: npm test. Throwaway database, invented people only. */
import "./throwaway-db";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

async function setup() {
  const { run, now, TABLES } = await import("../lib/db");
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  run("INSERT INTO colleges (id, slug, name, domains, created_at) VALUES (1,'demo','Demo College','college.example',?),(2,'other','Other College','other.example',?)", now(), now());
  for (const [id, name, college, admin] of [[1, "Riya Patil", 1, 0], [2, "Arjun Mane", 1, 0], [3, "Kabir Shaikh", 1, 0], [4, "Sneha Jadhav", 1, 0], [5, "Om Rao", 2, 0], [6, "Tara Admin", 1, 1], [7, "Asha Admin", 2, 1]] as const)
    run("INSERT INTO users (id, sub, name, verified, onboarded, college_id, admin, created_at) VALUES (?,?,?,1,1,?,?,?)", id, `t:${id}`, name, college, admin, now());
  const pid = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('Attend','x',1,1,?)", now()).lastInsertRowid);
  const other = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES ('BusPing','x',4,1,?)", now()).lastInsertRowid);
  run("INSERT INTO members (project_id, user_id, role) VALUES (?,1,'Lead'),(?,2,'Backend'),(?,3,'Design')", pid, pid, pid);
  run("INSERT INTO members (project_id, user_id, role, status) VALUES (?,4,'Former','left')", pid);
  run("INSERT INTO members (project_id, user_id, role) VALUES (?,4,'Lead')", other);
  return { pid, other };
}

test("mentions are stored as ids, kept only for the team, and shown with the names people have now", async () => {
  const { pid } = await setup();
  const { get, all } = await import("../lib/db");
  const { postMessage, teamMessage, plainText } = await import("../lib/teamchat");
  const { setAnonymous } = await import("../lib/identity");
  const r = postMessage(pid, 1, { text: "@[2] and @[4] look, @[5] too, @[team] standup at 6" });
  const stored = get("SELECT text FROM team_messages WHERE id=?", r.id).text as string;
  assert.equal(stored, "@[2] and @[4] look, @someone too, @[team] standup at 6", "someone never on the team becomes @someone; a former member keeps their id");
  assert.ok(!/Arjun|Sneha|Om Rao/.test(stored), "no name is stored");
  assert.deepEqual(r.mentioned.sort(), [2, 3], "mentioned: the team now, not the writer and not the former member");
  assert.deepEqual(all("SELECT user_id FROM team_mentions WHERE message_id=? ORDER BY user_id", r.id).map((x) => x.user_id), [2, 3]);
  const m = teamMessage(pid, 3, r.id)!;
  assert.deepEqual(m.names, { 2: "Arjun Mane", 4: "Sneha Jadhav" });
  assert.equal(m.mentionsMe, true);
  assert.equal(plainText(stored), "@Arjun Mane and @Sneha Jadhav look, @someone too, @team standup at 6");
  setAnonymous(get("SELECT * FROM users WHERE id=2"), true);
  const alias = get("SELECT name FROM users WHERE id=2").name as string;
  assert.equal(teamMessage(pid, 3, r.id)!.names[2], alias, "an anonymous teammate is shown by their alias");
});

test("replies quote a message of the same chat; a deleted one shows as deleted", async () => {
  const { pid, other } = await setup();
  const { get } = await import("../lib/db");
  const { postMessage, teamMessage, deleteMessage } = await import("../lib/teamchat");
  const a = postMessage(pid, 2, { text: "API is up, @[1] can you test?" });
  const elsewhere = postMessage(other, 4, { text: "not this chat" });
  const b = postMessage(pid, 1, { text: "On it", replyTo: a.id });
  const c = postMessage(pid, 1, { text: "sneaky", replyTo: elsewhere.id });
  assert.equal(get("SELECT reply_to FROM team_messages WHERE id=?", c.id).reply_to, null, "a reply to another project's message is not kept");
  const q = teamMessage(pid, 3, b.id)!.reply!;
  assert.deepEqual([q.id, q.from, q.text, q.gone], [a.id, "Arjun Mane", "API is up, @Riya Patil can you test?", false]);
  assert.equal(deleteMessage(pid, 2, a.id, "own"), null);
  assert.deepEqual(teamMessage(pid, 3, b.id)!.reply, { id: a.id, from: "Arjun Mane", text: "", gone: true });
});

test("edits are marked and re-check mentions; only the sender edits", async () => {
  const { pid } = await setup();
  const { postMessage, editMessage, teamMessage, maxRev } = await import("../lib/teamchat");
  const a = postMessage(pid, 2, { text: "first try" });
  assert.deepEqual(editMessage(pid, 3, a.id, "hijack"), { error: "You can only edit your own messages." });
  assert.equal(maxRev(pid), 0);
  assert.deepEqual(editMessage(pid, 2, a.id, "second try, @[3]"), { mentioned: [3] });
  const m = teamMessage(pid, 1, a.id)!;
  assert.equal(m.edited, true);
  assert.ok(m.rev > 0 && maxRev(pid) === m.rev, "an edit raises the change number");
  assert.deepEqual(editMessage(pid, 2, a.id, "second try, @[3]"), { mentioned: [] }, "no change, nobody alerted again");
  assert.deepEqual(editMessage(pid, 2, a.id, "   "), { error: "Write something, or delete the message instead." });
});

test("deleting: the sender, or the lead for anyone's message, and the chat says who removed it", async () => {
  const { pid } = await setup();
  const { get, all, run, now } = await import("../lib/db");
  const { postMessage, deleteMessage, react, teamMessage } = await import("../lib/teamchat");
  const { setPin } = await import("../lib/teamspace");
  const a = postMessage(pid, 2, { text: "@[3] secret plan" });
  react(pid, 3, a.id, "👍", true);
  setPin(pid, a.id, { id: 3, name: "Kabir Shaikh" }, true);
  assert.equal(deleteMessage(pid, 3, a.id, "own"), "You can only delete your own messages.");
  assert.equal(deleteMessage(pid, 1, a.id, "lead"), null);
  const m = teamMessage(pid, 3, a.id)!;
  assert.deepEqual([m.deleted, m.text, m.reactions.length, m.mentionsMe], ["lead", "", 0, false]);
  assert.equal(get("SELECT text FROM team_messages WHERE id=?", a.id).text, "", "the words are gone from the database too");
  assert.equal(all("SELECT 1 FROM team_pins WHERE message_id=?", a.id).length, 0, "and its pin");
  const own = postMessage(pid, 2, { text: "typo" });
  assert.equal(deleteMessage(pid, 1, own.id, "lead") ?? deleteMessage(pid, 2, own.id, "own"), null);
  assert.equal(teamMessage(pid, 1, own.id)!.deleted, "lead");
  const mine = postMessage(pid, 1, { text: "my own" });
  assert.equal(deleteMessage(pid, 1, mine.id, "lead"), null);
  assert.equal(teamMessage(pid, 2, mine.id)!.deleted, "own", "the lead deleting their own message is just a deletion");
  const sys = Number(run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'Someone joined','system',?)", pid, now()).lastInsertRowid);
  assert.equal(deleteMessage(pid, 1, sys, "lead"), "That message cannot be deleted.");
});

test("reactions: the fixed set only, one per person per emoji, and they reach open chats", async () => {
  const { pid } = await setup();
  const { postMessage, react, teamMessage, teamChanges } = await import("../lib/teamchat");
  const a = postMessage(pid, 2, { text: "shipped the login page" });
  assert.equal(react(pid, 1, a.id, "<img src=x>", true), "Pick one of the reactions.");
  for (const [u, e] of [[1, "🎉"], [3, "🎉"], [1, "👍"], [1, "🎉"]] as const) assert.equal(react(pid, u, a.id, e, true), null);
  const m = teamMessage(pid, 1, a.id)!;
  assert.deepEqual(m.reactions.map((r) => [r.emoji, r.count, r.mine]), [["👍", 1, true], ["🎉", 2, true]], "in the set's order, and adding twice counts once");
  react(pid, 1, a.id, "🎉", false);
  const ch = teamChanges(pid, 2, 0);
  assert.equal(ch.messages.length, 1);
  assert.deepEqual(ch.messages[0].reactions.map((r) => [r.emoji, r.count]), [["👍", 1], ["🎉", 1]]);
  assert.equal(teamChanges(pid, 2, ch.rev).messages.length, 0, "nothing new after the last change seen");
});

test("a retried send with the same browser id saves one message", async () => {
  const { pid } = await setup();
  const { all } = await import("../lib/db");
  const { postMessage } = await import("../lib/teamchat");
  const first = postMessage(pid, 2, { text: "hello", cid: "abc123def456" });
  const again = postMessage(pid, 2, { text: "hello", cid: "abc123def456" });
  assert.deepEqual([again.id, again.existed, first.existed], [first.id, true, false]);
  assert.equal(postMessage(pid, 3, { text: "hello", cid: "abc123def456" }).existed, false, "ids are per person");
  assert.equal(postMessage(pid, 2, { text: "bad id", cid: "x" }).existed, false, "a malformed id is ignored");
  assert.equal(all("SELECT 1 FROM team_messages WHERE user_id=2 AND text='hello'").length, 1);
});

test("search: words, file names and teammates' names; never deleted messages, system lines or people one blocked", async () => {
  const { pid } = await setup();
  const { run, now } = await import("../lib/db");
  const { postMessage, searchChat, deleteMessage } = await import("../lib/teamchat");
  postMessage(pid, 2, { text: "The 100% plan for the demo" });
  postMessage(pid, 3, { text: "ping @[2] about the demo video" });
  const gone = postMessage(pid, 2, { text: "demo secret" });
  deleteMessage(pid, 2, gone.id, "own");
  run("INSERT INTO team_messages (project_id, user_id, text, kind, created_at) VALUES (?,NULL,'demo joined','system',?)", pid, now());
  postMessage(pid, 3, { text: "", file: { kind: "file", key: "k".repeat(24), name: "demo-script.pdf", type: "application/pdf", size: 10, w: null, h: null, secs: null } });
  assert.deepEqual(searchChat(pid, 1, "demo").map((h) => h.text), ["demo-script.pdf", "ping @Arjun Mane about the demo video", "The 100% plan for the demo"]);
  assert.deepEqual(searchChat(pid, 1, "arjun").map((h) => h.text), ["ping @Arjun Mane about the demo video"], "a name finds mentions of that person");
  assert.equal(searchChat(pid, 1, "0%").length, 1, "% is searched for, not a wildcard");
  assert.equal(searchChat(pid, 1, "_").length, 0);
  run("INSERT INTO blocks (user_id, blocked_id) VALUES (1,3)");
  assert.deepEqual(searchChat(pid, 1, "demo").map((h) => h.from), ["Arjun Mane"]);
  assert.deepEqual(searchChat(pid, 1, "d"), [], "two letters at least");
});

test("blocking a teammate: their messages are folded, do not count as unread, and their mentions do not alert", async () => {
  const { pid } = await setup();
  const { run } = await import("../lib/db");
  const { postMessage, teamMessage, unreadTeam } = await import("../lib/teamchat");
  const { unreadTotals, alertable, setMute } = await import("../lib/hub");
  const a = postMessage(pid, 3, { text: "@[1] hello" });
  postMessage(pid, 2, { text: "normal" });
  assert.equal(unreadTeam(pid, 1), 2);
  run("INSERT INTO blocks (user_id, blocked_id) VALUES (1,3)");
  assert.equal(teamMessage(pid, 1, a.id)!.blocked, true);
  assert.equal(teamMessage(pid, 2, a.id)!.blocked, false, "only for the person who blocked");
  assert.equal(unreadTeam(pid, 1), 1);
  setMute(pid, 1, "mentions");
  assert.equal(unreadTotals(1).messages, 0, "a muted chat counts mentions only, and not from someone blocked");
  assert.deepEqual(alertable(pid, [1, 2], [1], 3), [2], "nobody is alerted about someone they blocked");
  assert.deepEqual(alertable(pid, [1, 2], [1], 2), [1, 2]);
});

test("reports: the admins of that college get that one message and its file, nothing else; removal shows in the chat", async () => {
  const { pid } = await setup();
  const { get, run, now } = await import("../lib/db");
  const { postMessage, reportSnapshot, deleteMessage, releaseReportedFile, teamMessage } = await import("../lib/teamchat");
  const { fileFor } = await import("../lib/fileaccess");
  const { save, uploadDir } = await import("../lib/files");
  const key = save(Buffer.from("%PDF-1.4 fake"));
  const other = save(Buffer.from("%PDF-1.4 other"));
  const bad = postMessage(pid, 3, { text: "nasty words @[2]", file: { kind: "file", key, name: "bad.pdf", type: "application/pdf", size: 12, w: null, h: null, secs: null } });
  postMessage(pid, 3, { text: "", file: { kind: "file", key: other, name: "fine.pdf", type: "application/pdf", size: 12, w: null, h: null, secs: null } });
  const snap = reportSnapshot(pid, bad.id)!;
  const s = JSON.parse(snap.snapshot);
  assert.deepEqual([s.author, s.text, s.file.key, s.message], [3, "nasty words @[2]", key, bad.id], "ids, not names; only this message");
  assert.ok(!snap.snapshot.includes("Kabir") && !snap.snapshot.includes("Arjun"));
  const admin = get("SELECT * FROM users WHERE id=6"), elsewhere = get("SELECT * FROM users WHERE id=7"), classmate = get("SELECT * FROM users WHERE id=4");
  assert.equal(fileFor(key, admin), null, "before a report, admins cannot open team files");
  run("INSERT INTO reports (by_id, kind, target_id, reason, reason_kind, created_at, college_id, snapshot, file_key) VALUES (2,'team_message',?,'abusive','abuse',?,1,?,?)", bad.id, now(), snap.snapshot, key);
  assert.ok(fileFor(key, admin), "the college's admin can open the reported file");
  assert.equal(fileFor(other, admin), null, "but no other file from the chat");
  assert.equal(fileFor(key, elsewhere), null, "nor can another college's admin");
  assert.equal(fileFor(key, classmate), null, "nor someone off the team");
  // The sender deletes it while the report is open: the file stays for the admins until the report closes.
  deleteMessage(pid, 3, bad.id, "own");
  assert.ok(fs.existsSync(path.join(uploadDir(), key)));
  run("UPDATE reports SET open=0 WHERE file_key=?", key);
  releaseReportedFile(key);
  assert.ok(!fs.existsSync(path.join(uploadDir(), key)), "then it goes for good");
  // An admin removing a message: the team sees who removed it.
  const again = postMessage(pid, 3, { text: "more" });
  deleteMessage(pid, 6, again.id, "admin");
  assert.equal(teamMessage(pid, 1, again.id)!.deleted, "admin");
});

test("cards: a link to one of the project's tasks or pages shows it as it is now; other projects' are ignored", async () => {
  const { pid, other } = await setup();
  const { run, now } = await import("../lib/db");
  const { postMessage, teamMessage, validRef } = await import("../lib/teamchat");
  const task = Number(run("INSERT INTO team_tasks (project_id, title, status, assignee_id, due, position, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", pid, "Fix login", "doing", 2, 20420, 1, 1, now(), now()).lastInsertRowid);
  const theirs = Number(run("INSERT INTO team_tasks (project_id, title, status, position, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", other, "Not yours", "todo", 1, 4, now(), now()).lastInsertRowid);
  const a = postMessage(pid, 1, { text: `see http://localhost:4000/projects/${pid}/tasks?task=${task}` });
  assert.deepEqual(teamMessage(pid, 2, a.id)!.card, { kind: "task", id: task, title: "Fix login", status: "Doing", sub: "Arjun Mane · due 28 Nov", href: `/projects/${pid}/tasks?task=${task}`, gone: false });
  const b = postMessage(pid, 1, { text: `/projects/${other}/tasks?task=${theirs}` });
  assert.equal(teamMessage(pid, 2, b.id)!.card, null);
  assert.equal(validRef(pid, "task", theirs), null);
  assert.equal(postMessage(pid, 1, { text: "", ref: { kind: "task", id: theirs } }).id > 0, true);
  run("UPDATE team_tasks SET status='done', deleted_at=? WHERE id=?", now(), task);
  assert.deepEqual([teamMessage(pid, 2, a.id)!.card!.status, teamMessage(pid, 2, a.id)!.card!.gone], ["Deleted", true]);
});

test("account deletion clears their chat words, files, reactions, mentions, settings and reported words", async () => {
  const { pid } = await setup();
  const { all, get, run, now } = await import("../lib/db");
  const { postMessage, react, forgetTeamChat, reportSnapshot } = await import("../lib/teamchat");
  const { setMute } = await import("../lib/hub");
  const { save, uploadDir } = await import("../lib/files");
  const key = save(Buffer.from("GIF89a"));
  const a = postMessage(pid, 3, { text: "@[2] photo", file: { kind: "image", key, name: "p.gif", type: "image/gif", size: 6, w: 1, h: 1, secs: null } });
  const b = postMessage(pid, 2, { text: "nice @[3]" });
  react(pid, 3, b.id, "❤️", true);
  react(pid, 2, a.id, "👍", true);
  setMute(pid, 3, "none");
  const snap = reportSnapshot(pid, a.id)!;
  run("INSERT INTO reports (by_id, kind, target_id, reason, created_at, college_id, snapshot, file_key) VALUES (2,'team_message',?,'x',?,1,?,?)", a.id, now(), snap.snapshot, key);
  forgetTeamChat(3);
  assert.equal(all("SELECT 1 FROM team_messages WHERE user_id=3").length, 0);
  assert.equal(all("SELECT 1 FROM team_reactions WHERE user_id=3 OR message_id=?", a.id).length, 0);
  assert.equal(all("SELECT 1 FROM team_mentions WHERE user_id=3 OR message_id=?", a.id).length, 0);
  assert.equal(all("SELECT 1 FROM team_prefs WHERE user_id=3").length, 0);
  assert.equal(get("SELECT snapshot FROM reports WHERE target_id=?", a.id).snapshot, null);
  assert.ok(!fs.existsSync(path.join(uploadDir(), key)));
  assert.equal(all("SELECT 1 FROM team_messages WHERE id=?", b.id).length, 1, "teammates' messages stay");
});

test("export: their chat words with names shown, their reactions and settings", async () => {
  const { pid } = await setup();
  const { get } = await import("../lib/db");
  const { postMessage, react, deleteMessage } = await import("../lib/teamchat");
  const { setMute } = await import("../lib/hub");
  const { exportData } = await import("../lib/export");
  const a = postMessage(pid, 1, { text: "@[2] review please" });
  const gone = postMessage(pid, 1, { text: "oops" });
  deleteMessage(pid, 1, gone.id, "own");
  const theirs = postMessage(pid, 2, { text: "done @[1]" });
  react(pid, 1, theirs.id, "✅", true);
  setMute(pid, 1, "mentions");
  const e = exportData(get("SELECT * FROM users WHERE id=1")) as unknown as Record<string, unknown[]>;
  const written = e.team_chat_messages_written as { id: number; text: string; deleted_kind: string | null }[];
  assert.deepEqual(written.map((m) => [m.id, m.text, m.deleted_kind]), [[a.id, "@Arjun Mane review please", null], [gone.id, "", "own"]]);
  assert.deepEqual((e.team_chat_reactions_given as { emoji: string }[]).map((r) => r.emoji), ["✅"]);
  assert.deepEqual((e.team_chat_mentions_of_you as { message_id: number }[]).map((r) => r.message_id), [theirs.id]);
  assert.deepEqual(e.team_chat_alert_settings, [{ project_id: pid, mute: "mentions" }]);
  assert.ok(!JSON.stringify(written).includes("done"), "teammates' messages are not in it");
});
