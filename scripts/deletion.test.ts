/* Deleting an account (lib/erase.js) and the one-time clean-up for accounts deleted before it (scripts/clean-deleted.js).
   Everything is done through the real actions and routes, by invented people, then looked for in every stored cell, every
   file and what the people left are shown. Run with: npm test. Throwaway database. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createElement, type ReactNode } from "react";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "connect-deletion-"));
process.env.DATABASE_PATH = path.join(scratch, "test.db");
after(() => fs.rmSync(scratch, { recursive: true, force: true })); // the uploads and backups with it
// Nothing may leave the test: no email, push, call relay or AI.
for (const k of ["SMTP_URL", "RESEND_API_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "CLOUDFLARE_TURN_KEY_ID", "METERED_DOMAIN", "TURN_URLS", "GEMINI_API_KEY", "ADMIN_EMAILS", "COLLEGE_EMAIL_DOMAIN", "APP_URL"])
  delete process.env[k];

/* The little of Next.js that actions, routes and pages need outside a request. */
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
req.extensions[".css"] = () => {};

const CAST = { gone: "Zephyra Quillfeather", lead: "Avel Quistmere", mate: "Dessa Morvaine", fan: "Ivo Marrowgate", admin: "Hessa Underbough" };
type Who = keyof typeof CAST;
const OTHERS: Who[] = ["lead", "mate", "fan", "admin"];

/* In everything the leaving person types that has to go. */
const MARK = "zqx7";
/* Long enough to be shortened, with an emoji where the cut falls: SQLite stores half an emoji as a replacement mark. */
const long = (what: string, cut: number) => `${what} ${MARK} `.padEnd(cut - 4, ".") + "😀 and the rest of it";
const SAID = {
  question: long("Does the kite fly in rain", 60), reply: long("It does, with a new tail", 60),
  post: long("Wind sensor works", 90), note: long("I can solder", 80), feedback: long("The board is slow on my phone", 80),
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const png = (name: string) => new File([PNG], name, { type: "image/png" });

let lastId = 0; // never reused: the actions' rate limits are kept per id for as long as the process runs
let passed = 0;
const clock = Date.now.bind(Date);
Date.now = () => clock() + passed * 1000;

async function html(node: ReactNode) {
  const { prerender } = await import("react-dom/static");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const { prelude } = await prerender(createElement(AppRouterContext.Provider, { value: router as never }, node));
  return new Response(prelude as unknown as ReadableStream).text();
}
async function page(rel: string) {
  const app = path.join(process.cwd(), "app");
  const file = ["", ...fs.readdirSync(app).filter((d) => /^\(.+\)$/.test(d))].map((d) => path.join(app, d, rel)).find((f) => fs.existsSync(f));
  assert.ok(file, `no page at ${rel}`);
  const m = await import(file);
  return m.default.default ?? m.default;
}

type Opts = { step?: number; anonymous?: "before" | "switched" | "over" };

/* A small community in which `gone` uses every part of Connect that keeps words, files or details. */
async function world({ step = 5, anonymous }: Opts = {}) {
  const { all, get, run, now, TABLES } = await import("../lib/db");
  const { sessionToken, recordLogin } = await import("../lib/auth");
  const { formOf, redirectedTo, outcomeOf } = await import("../lib/bridge");
  const { uploadDir } = await import("../lib/files");
  const { trustDevice, newLoginCode } = await import("../lib/twostep");
  const { notify } = await import("../lib/notify");
  const { setAnonymousMode } = await import("../app/identity-actions");
  const A = await import("../app/actions");
  const Chat = await import("../app/chat-actions");
  const Team = await import("../app/team-actions");
  const Feed = await import("../app/feed-actions");
  const { toggleFollow } = await import("../app/follow");

  for (const t of TABLES) run(`DELETE FROM ${t}`);
  const old = now() - 400 * 86400;
  const college = Number(run("INSERT INTO colleges (slug, name, domains, status, created_at) VALUES ('testfield','Testfield','testfield.example','active',?)", old).lastInsertRowid);
  const id = {} as Record<Who, number>;
  for (const who of Object.keys(CAST) as Who[]) {
    id[who] = ++lastId;
    run("INSERT INTO users (id, sub, name, email, college_email, email_verified, picture, role, admin, super, verified, onboarded, college_id, created_at) VALUES (?,?,?,?,?,1,?,'student',?,?,1,1,?,?)",
      id[who], `t:${id[who]}`, CAST[who], `${who === "gone" ? MARK : who}@mail.example`, `${who === "gone" ? MARK : who}@testfield.example`,
      who === "gone" ? `https://photos.example/${MARK}.jpg` : null, who === "admin" ? 1 : 0, who === "admin" ? 1 : 0, college, old);
    run("INSERT INTO identities (sub, user_id) VALUES (?,?)", `t:${id[who]}`, id[who]);
  }

  const u = (who: Who) => get("SELECT * FROM users WHERE id=?", id[who]);
  const as = (who: Who, pause = step) => {
    passed += pause;
    jar.set("sid", sessionToken(id[who], u(who).session_v ?? 0));
  };
  async function act(who: Who, action: (fd: FormData) => Promise<unknown>, fields: Record<string, string | number | boolean | File> = {}, pause = step) {
    as(who, pause);
    const fd = formOf({});
    for (const [k, v] of Object.entries(fields)) if (v !== false) fd.set(k, v instanceof File ? v : v === true ? "on" : String(v));
    let to: string | null = null;
    try { await action(fd); } catch (e) { if ((to = redirectedTo(e)) === null) throw e; }
    const out = outcomeOf(to);
    assert.ok(out.ok, `${who}, ${action.name}: ${out.ok ? "" : out.error}`);
  }
  async function post(who: Who, route: { POST: (r: Request) => Promise<Response> }, body: object, status = 200) {
    as(who);
    const form = body instanceof FormData;
    const res = await route.POST(new Request("http://localhost:4000/api/test", {
      method: "POST", body: form ? body : JSON.stringify(body), headers: { origin: "http://localhost:4000", host: "localhost:4000", ...(form ? {} : { "content-type": "application/json" }) },
    }));
    assert.equal(res.status, status, `${who}: ${status === 200 ? await res.clone().text() : res.status}`);
    return status === 200 ? res.json() : null;
  }
  const form = (fields: Record<string, string | File>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };

  await act("gone", A.saveProfile, { branch: `Branch ${MARK}`, grad_year: 2031, skills: `Skill ${MARK}`, about: `About ${MARK}`, github: `https://github.com/${MARK}`, linkedin: `https://linkedin.com/in/${MARK}`, website: `https://${MARK}.example` });
  if (anonymous) await act("gone", setAnonymousMode, { on: 1 });

  // Signed history: a shipped project, its split and ticks, a vouch, and evidence that was judged.
  const lantern = Number(run("INSERT INTO projects (name, pitch, status, lead_id, pot, college_id, created_at, shipped_at) VALUES ('Lantern','A lamp','shipped',?,100,?,?,?)", id.lead, college, old, now() - 86400).lastInsertRowid);
  run("INSERT INTO project_skills (project_id, skill) VALUES (?, 'python')", lantern);
  const team: Who[] = ["lead", "mate", "gone"];
  for (const who of team) run("INSERT INTO members (project_id, user_id, role, did) VALUES (?,?,?,?)", lantern, id[who], "Builder", `Built the ${who} part`);
  for (const from of team) for (const to of team) if (from !== to) {
    run("INSERT INTO allocations (project_id, from_id, to_id, pct) VALUES (?,?,?,50)", lantern, id[from], id[to]);
    run("INSERT INTO member_skills (project_id, user_id, skill, by_id) VALUES (?,?,'python',?)", lantern, id[to], id[from]);
  }
  await act("gone", A.vouch, { to: id.lead });

  const project = async (who: Who, name: string) => {
    await act(who, A.createProject, { name, pitch: `${name} pitch`, milestones: "First light", roles: "Builder\nScout" });
    return get("SELECT id FROM projects WHERE name=?", name).id as number;
  };
  const role = (p: number, title = "Builder") => get("SELECT id FROM roles WHERE project_id=? AND title=?", p, title).id as number;
  const kite = await project("lead", "Kite"), otter = await project("fan", "Otter"), reef = await project("fan", "Reef"), moss = await project("mate", "Moss"), fern = await project("mate", "Fern");
  await act("lead", A.answerRequest, { request: await ask("mate", kite, "Scout", "I can sew"), answer: "accept" });
  async function ask(who: Who, p: number, title: string, note: string) {
    await act(who, A.requestJoin, { role: role(p, title), note });
    return get("SELECT id FROM requests WHERE project_id=? AND user_id=?", p, id[who]).id as number;
  }
  await act("lead", A.answerRequest, { request: await ask("gone", kite, "Builder", SAID.note), answer: "accept" });
  await act("fan", A.answerRequest, { request: await ask("gone", otter, "Builder", `Declined ${MARK}`), answer: "decline" });
  await ask("gone", moss, "Builder", `Withdrawn ${MARK}`);
  await act("gone", A.withdrawRequest, { id: moss });
  await ask("gone", fern, "Builder", `Role closed ${MARK}`);
  await act("mate", A.closeRole, { role: role(fern) });

  await act("fan", toggleFollow, { id: kite });
  await act("admin", toggleFollow, { id: kite });
  await act("gone", toggleFollow, { id: otter });
  // Questions and answers, both ways. The same words from someone who stays must stay.
  await act("fan", A.postComment, { id: kite, text: "Is it open to first years?" });
  await act("gone", A.postComment, { id: kite, text: SAID.reply });
  await act("lead", A.postComment, { id: kite, text: "Yes, come on Friday" });
  await act("gone", A.postComment, { id: otter, text: SAID.question });
  await act("lead", A.postComment, { id: otter, text: "Is it open to first years?" });
  await act("gone", A.postComment, { id: otter, text: `Never mind ${MARK}` });
  await act("gone", A.deleteComment, { comment: get("SELECT id FROM comments WHERE user_id=? ORDER BY id DESC", id.gone).id });
  await act("gone", A.postUpdate, { id: kite, text: SAID.post });
  await act("lead", A.postUpdate, { id: kite, text: "Tail is sewn" });

  const evidence = async (title: string, extra: Record<string, string | number | File> = {}) => {
    await act("gone", A.submitEvidence, { kind: "hackathon", title: `${title} ${MARK}`, url: `https://proof.example/${MARK}`, skills: "python", ...extra });
    return get("SELECT id FROM evidence WHERE user_id=? ORDER BY id DESC", id.gone).id as number;
  };
  await act("admin", A.decideEvidence, { evidence: await evidence("Rejected hack"), answer: "reject", note: `Not the same person ${MARK}` });
  await act("gone", A.removeEvidence, { evidence: await evidence("Removed hack") });
  await evidence("Waiting hack", { teammate: id.mate, file: png(`cert ${MARK}.png`) });
  await act("gone", A.sendFeedback, { kind: "bug", text: SAID.feedback, page: `/projects/${kite}` });

  const commission = Number(run("INSERT INTO commissions (college_id, client_id, title, brief, reward, deadline, created_at) VALUES (?,?,'Draw a map','A map of the whole campus',5,?,?)", college, id.fan, now() + 9999, old).lastInsertRowid);
  await act("gone", A.applyCommission, { id: commission, note: `Pick me ${MARK}` });
  run("UPDATE commission_apps SET status='declined'");
  run("INSERT INTO commissions (college_id, client_id, title, brief, reward, money, money_note, deadline, created_at) VALUES (?,?,'Paint a sign',?,5,500,?,?,?)", college, id.gone, `Call me about the sign ${MARK}`, `UPI ${MARK}@bank.example`, now() + 9999, old);
  run("INSERT INTO gifts (college_id, from_id, to_id, amount, note, created_at) VALUES (?,?,?,2,?,?)", college, id.gone, id.mate, `For your stake ${MARK}`, now());
  run("INSERT INTO gifts (college_id, from_id, to_id, amount, note, created_at) VALUES (?,?,?,1,'Thanks for the map',?)", college, id.fan, id.gone, now());

  as("gone");
  assert.ok("message" in (await Chat.sendMessage(id.fan, `Hello ${MARK}`)));
  as("lead");
  assert.ok("message" in (await Chat.sendMessage(id.mate, "Kickoff at six")));
  await post("gone", await import("../app/api/messages/attach/route"), form({ to: String(id.fan), file: png(`photo ${MARK}.png`) }));
  await post("lead", await import("../app/api/messages/attach/route"), form({ to: String(id.mate), file: png("plan.png") }));
  await post("gone", await import("../app/(app)/share/route"), form({ text: `Shared ${MARK}`, files: png(`shared ${MARK}.png`) }), 303);
  await post("gone", await import("../app/api/me/photo/route"), form({ file: png("me.png") }));

  as("lead");
  assert.ok("message" in (await Team.sendTeamMessage(kite, "Demo is Friday")));
  as("gone");
  const said = await Team.sendTeamMessage(kite, `Team ${MARK}`);
  assert.ok("message" in said);
  as("lead");
  assert.ok("pins" in (await Team.pinTeamMessage(kite, said.message.id, true)));
  await post("gone", await import("../app/api/team/attach/route"), form({ project: String(kite), file: png(`rig ${MARK}.png`) }));
  run("INSERT INTO team_tasks (project_id, title, assignee_id, created_at, updated_at) VALUES (?,'Sew the tail',?,?,?)", kite, id.gone, now(), now());

  // Ideas both ways, a weekly check-in, a club plan they are going to, and a role alert they were sent.
  const Ideas = await import("../app/idea-actions");
  await act("gone", Ideas.postIdeaForm, { title: `Idea ${MARK}`, about: `Why ${MARK}`, skills: "python" });
  await act("fan", Ideas.postIdeaForm, { title: "A map of every water tap", about: "So nobody walks far", skills: "" });
  const idea = (title: string) => get("SELECT id FROM ideas WHERE title=?", title).id as number;
  as("mate");
  assert.ok("votes" in (await Ideas.voteIdeaAction(idea(`Idea ${MARK}`), true)));
  as("gone");
  assert.ok("votes" in (await Ideas.voteIdeaAction(idea("A map of every water tap"), true)));
  assert.ok("weeks" in (await (await import("../app/checkin-actions")).saveMyCheckin(kite, { done: `Did ${MARK}`, next: `Next ${MARK}`, stuck: `Stuck ${MARK}` })));
  const club = Number(run("INSERT INTO clubs (name, about, lead_id, college_id, status) VALUES ('Kite flyers','',?,?,'active')", id.lead, college).lastInsertRowid);
  const plan = Number(run("INSERT INTO club_plans (club_id, title, day, created_by, created_at) VALUES (?,'Fly at dawn',?,?,?)", club, now() + 86400, id.lead, now()).lastInsertRowid);
  assert.ok("going" in (await (await import("../app/plan-actions")).rsvpPlan(plan, true)));
  run("INSERT INTO role_alerts (role_id, user_id, created_at) VALUES (?,?,?)", role(otter, "Scout"), id.gone, now());

  // Details kept only for them.
  await act("gone", A.addClaim, { text: `Claim ${MARK}` });
  await act("gone", A.saveSettings, { email_notes: true, follow_notes: true, calls_on: true, dm_from: "team", open_to_join: true });
  run("UPDATE users SET resume=?, stats_on=0, two_step=0, terms_at=?, inbox_prev=?, inbox_read_at=? WHERE id=?", `Resume ${MARK}`, now(), now(), now(), id.gone);
  recordLogin(id.gone, "Chrome on Windows", notify);
  trustDevice(id.gone, `Laptop ${MARK}`);
  newLoginCode(id.gone);
  run("INSERT INTO codes (user_id, email, code, expires) VALUES (?,?,'123456',?)", id.gone, `${MARK}@work.example`, now() + 900);
  run("INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?,?,'k','a',?)", `https://push.example/${MARK}`, id.gone, now());
  run("INSERT INTO activity (day, user_id) VALUES (20000, ?)", id.gone);
  run("INSERT INTO blocks (user_id, blocked_id) VALUES (?,?)", id.gone, id.admin);
  run("INSERT INTO review_invites (project_id, reviewer_id, created_at) VALUES (?,?,?)", reef, id.gone, now());
  as("gone");
  assert.equal(await Feed.hideFromFeed(reef, true), true);
  run("INSERT INTO proof_checks (project_id, by_id, report, created_at) VALUES (?,?,?,?)", kite, id.lead,
    JSON.stringify({ v: 1, repos: [], sites: [], videos: [], unread: [], outsiders: [], total: 0, checks: [], members: [{ slot: 1, userId: id.gone, role: "Builder", did: "", login: MARK, commits: 0, share: 0, lastAt: null, matchedBy: null }] }), now());

  await post("gone", await import("../app/api/team-call/route"), { action: "join", project: kite, device: "gone-device-0001", video: true });
  const ring = await post("gone", await import("../app/api/calls/route"), { action: "start", to: id.lead, device: "gone-device-0001" });

  if (anonymous === "switched") await act("gone", setAnonymousMode, { on: 1, fresh: 1 });
  if (anonymous === "over") await act("gone", setAnonymousMode, { on: 0 });
  await ask("gone", reef, "Builder", `Still waiting ${MARK}`);

  /* Every row of every table, by table and rowid. */
  function rows() {
    const out = new Map<string, Record<string, unknown>>();
    for (const t of TABLES) for (const r of all(`SELECT rowid AS _row, * FROM ${t}`)) out.set(`${t}#${r._row}`, { ...r });
    return out;
  }
  const files = () => (fs.existsSync(uploadDir()) ? fs.readdirSync(uploadDir()) : []);
  /* Files only the leaving person's records point at. */
  const theirFiles = [
    ...all("SELECT file_key FROM messages WHERE (from_id=? OR to_id=?) AND file_key IS NOT NULL", id.gone, id.gone),
    ...all("SELECT file_key FROM team_messages WHERE user_id=? AND file_key IS NOT NULL", id.gone),
    ...all("SELECT file_key FROM evidence WHERE user_id=? AND file_key IS NOT NULL", id.gone),
    ...all("SELECT photo_key file_key FROM users WHERE id=?", id.gone),
  ].map((r) => r.file_key as string).concat(all("SELECT files FROM shares WHERE user_id=?", id.gone).flatMap((r) => JSON.parse(r.files).map((f: { key: string }) => f.key)));
  const lostFiles = () => theirFiles.filter((k) => files().includes(k));

  /* Everything the people who stay are shown of it. */
  async function shown() {
    const { inbox } = await import("../lib/account");
    const { teamMessages } = await import("../lib/teamchat");
    const { pins } = await import("../lib/teamspace");
    const { GET } = await import("../app/api/me/export/route");
    const Inbox = await page("inbox/page.tsx"), Project = await page("projects/[id]/page.tsx"), Board = await page("work/page.tsx"), Admin = await page("admin/page.tsx"), Funding = await page("funding/page.tsx");
    const Ideas = await page("ideas/page.tsx"), Clubs = await page("clubs/page.tsx");
    const { loadCheckins } = await import("../app/checkin-actions");
    const { jump } = await import("../lib/jump");
    const out: string[] = [JSON.stringify(teamMessages(kite, id.lead)), JSON.stringify(pins(kite))];
    for (const who of OTHERS) {
      as(who, 0);
      out.push(JSON.stringify(inbox(u(who))), await (await GET()).text(), await html(await Inbox()), await html(await Funding()));
      out.push(await html(await Board({ searchParams: Promise.resolve({}) })));
      out.push(await html(await Ideas({ searchParams: Promise.resolve({}) })), await html(await Clubs()), JSON.stringify(await loadCheckins(kite)), JSON.stringify(jump(u(who), MARK.slice(0, 8))));
      for (const p of [kite, otter, reef]) out.push(await html(await Project({ params: Promise.resolve({ id: String(p) }) })));
      if (who === "admin") out.push(await html(await Admin()));
    }
    return out;
  }

  /* Notices written before they carried whose words they quote. */
  const asOldRows = () => {
    if (all("PRAGMA table_info(notifications)").some((c) => c.name === "author_id")) run("UPDATE notifications SET author_id=NULL");
  };
  return {
    id, college, kite, otter, reef, lantern, ring: ring.id as number, all, get, run, now, u, as, act, rows, files, theirFiles, lostFiles, shown, asOldRows,
    remove: () => act("gone", A.deleteAccount, { confirm: "delete", back: "/settings" }, 0),
  };
}
type World = Awaited<ReturnType<typeof world>>;

const marked = (w: World) => [...w.rows()].flatMap(([at, r]) => Object.entries(r).filter(([, v]) => typeof v === "string" && v.includes(MARK)).map(([col]) => `${at}.${col}`));
async function assertErased(w: World, label: string) {
  assert.deepEqual(marked(w), [], `${label}: words or details still stored`);
  assert.deepEqual(w.lostFiles(), [], `${label}: files still on disk`);
  assert.deepEqual((await w.shown()).flatMap((t, i) => (t.includes(MARK) ? [i] : [])), [], `${label}: still shown to someone`);
}

/* ---------- deleting an account ---------- */

const CASES: [label: string, opts: Opts, oldRows: boolean][] = [
  ["notices written from now on", {}, false],
  ["notices written before", {}, true],
  ["notices written before, all in one second", { step: 0 }, true],
  ["anonymous throughout", { anonymous: "before" }, false],
  ["anonymous throughout, older notices", { anonymous: "before" }, true],
  ["alias switched since, older notices", { anonymous: "switched" }, true],
  ["named again since, older notices", { anonymous: "over" }, true],
];
for (const [label, opts, oldRows] of CASES)
  test(`deleting an account takes back what they typed and their details: ${label}`, async () => {
    const w = await world(opts);
    if (oldRows) w.asOldRows();
    const copies = w.all("SELECT text, href FROM notifications WHERE user_id<>? AND text LIKE ?", w.id.gone, `%${MARK}%`);
    for (const href of ["#questions", "#requests", "#evidence", "/admin/feedback", `/projects/${w.kite}`])
      assert.ok(copies.some((c) => c.href.endsWith(href)), `the test made no copy under ${href}`);
    await w.remove();
    await assertErased(w, label);
  });

test("every table, and every column about the person, has been decided", async () => {
  const { TABLES } = await import("../lib/db");
  const erased = ["users", "codes", "requests", "claims", "club_members", "identities", "notifications", "updates", "messages", "voice_calls", "call_signals", "shares", "push_subs", "blocks",
    "comments", "follows", "feedback", "login_codes", "trusted_devices", "project_seen", "review_invites", "evidence", "commissions", "commission_apps", "gifts", "activity", "proof_checks",
    "team_messages", "team_reads", "team_pins", "team_tasks", "team_call_people", "team_signals", "team_reactions", "team_mentions", "team_prefs",
    "ideas", "idea_votes", "checkins", "plan_rsvps", "role_alerts"];
  // The team's and the community's records, and what credit and teammates' signed history are worked out from.
  const kept = ["projects", "members", "roles", "proofs", "milestones", "reviews", "allocations", "gone_votes", "vouches", "clubs", "club_plans", "calls", "applications", "grants", "grant_parts",
    "reports", "colleges", "audits", "revoked", "review_log", "project_skills", "member_skills", "role_skills", "live_checks", "commission_skills", "commission_milestones", "team_notes", "team_calls", "team_task_events"];
  assert.deepEqual([...TABLES].sort(), [...erased, ...kept].sort(), "decide what deleting an account does to a new table");

  const w = await world({ anonymous: "switched" });
  w.run("UPDATE users SET admin=1, super=1 WHERE id=?", w.id.gone);
  const was = w.u("gone");
  await w.remove();
  const after = w.u("gone");
  const left: Record<string, unknown> = { id: was.id, role: "student", verified: 1, onboarded: 1, college_id: w.college, created_at: was.created_at, session_v: was.session_v, was_admin: 1 };
  Object.assign(left, {
    sub: after.sub, name: "Deleted user", email: null, email_verified: 0, college_email: null, picture: null, branch: "", grad_year: null, about: "", skills: "", resume: null,
    github: "", linkedin: "", website: "", photo_key: null, photo_mime: null, anon: 0, anon_since: 0, alias: null, real_name: null, real_picture: null,
    admin: 0, super: 0, suspended: 1, deleted: 1, open_to_join: 0, email_notes: 0, follow_notes: 0, calls_on: 0, dm_from: "all", two_step: 1, stats_on: 1,
    last_login_at: null, last_login_ua: "", inbox_prev: 0, inbox_read_at: 0, terms_at: null, role_alerts: 0, quiet_from: -1, quiet_to: -1, quiet_calls: 1,
  });
  assert.deepEqual({ ...after }, left);
  assert.match(after.sub, /^deleted:/);
});

test("nothing that is erased still points at the account", async () => {
  const w = await world();
  const g = w.id.gone, t = w.now();
  // What the world does not already hold.
  w.run("INSERT INTO clubs (name, lead_id, college_id) VALUES ('Kite club',?,?)", w.id.lead, w.college);
  w.run("INSERT INTO club_members (club_id, user_id) SELECT id, ? FROM clubs", g);
  w.run("INSERT INTO blocks (user_id, blocked_id) VALUES (?,?)", w.id.mate, g);
  w.run("INSERT OR IGNORE INTO team_reads (project_id, user_id) VALUES (?,?)", w.kite, g);
  w.run("INSERT INTO team_signals (call_id, to_id, to_device, from_id, from_device, type, created_at) VALUES (1,?,'a',?,'b','left',?)", w.id.lead, g, t);
  const open = w.run("INSERT INTO commissions (college_id, client_id, title, brief, reward, created_at) VALUES (?,?,'Mend a net','',1,?)", w.college, w.id.fan, t).lastInsertRowid;
  w.run("INSERT INTO commission_apps (commission_id, user_id) VALUES (?,?)", open, g);

  const by = (column: string, ...tables: string[]) => tables.map((table) => [table, `${column}=:id`]);
  const erased = [
    ...by("user_id", "identities", "codes", "login_codes", "trusted_devices", "push_subs", "activity", "project_seen", "team_reads", "follows", "club_members", "claims", "comments", "feedback", "shares", "notifications", "team_messages", "team_call_people"),
    ...by("user_id", "ideas", "idea_votes", "checkins", "plan_rsvps", "role_alerts"),
    ...by("reviewer_id", "review_invites"), ...by("author_id", "notifications"), ...by("assignee_id", "team_tasks"), ...by("user_id", "blocks"), ...by("blocked_id", "blocks"),
    ["requests", "user_id=:id AND status='pending'"], ["commission_apps", "user_id=:id AND status='pending'"], ["commissions", "client_id=:id AND status='open'"],
    ["evidence", "user_id=:id AND status='pending'"], ["messages", "from_id=:id OR to_id=:id"], ["voice_calls", "caller_id=:id OR callee_id=:id"], ["team_signals", "from_id=:id OR to_id=:id"],
  ];
  const { db } = await import("../lib/db");
  const count = () => erased.map(([table, where]) => [table, where, (db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get({ id: g }) as { n: number }).n] as const);
  assert.deepEqual(count().filter(([, , n]) => !n), [], "the test has one of each");
  await w.remove();
  assert.deepEqual(count().filter(([, , n]) => n), []);
  assert.equal(w.u("gone").anon_since, null, "someone never anonymous is not marked as if they had been");
});

test("only a notice that quotes someone's words names an author", async () => {
  const w = await world();
  const { logUpdate } = await import("../lib/notify");
  const { requestJoin } = await import("../app/actions");
  const last = () => w.get("SELECT * FROM notifications ORDER BY id DESC");
  logUpdate(w.kite, w.id.gone, "Milestone done: First light");
  assert.match(last().text, /Milestone done/);
  assert.equal(last().author_id, 0, "an event");
  await w.act("fan", requestJoin, { role: w.get("SELECT r.id FROM roles r JOIN projects p ON p.id=r.project_id WHERE p.name='Moss' AND r.title='Scout'").id });
  assert.match(last().text, /asked to join Moss/);
  assert.equal(last().author_id, 0, "a request with no note");
});

for (const oldRows of [false, true])
  test(`nothing of anyone else's is touched${oldRows ? ", older notices included" : ""}`, async () => {
    const w = await world();
    if (oldRows) w.asOldRows();
    const gone = w.id.gone, before = w.rows();
    const theirMessages = new Set(w.all("SELECT id FROM team_messages WHERE user_id=?", gone).map((r) => r.id));
    const theirIdeas = new Set(w.all("SELECT id FROM ideas WHERE user_id=?", gone).map((r) => r.id));
    assert.ok(w.all("SELECT 1 FROM idea_votes WHERE user_id<>? AND idea_id IN (SELECT id FROM ideas WHERE user_id=?)", gone, gone).length, "someone wanted their idea");
    const mine: Record<string, (r: Record<string, unknown>) => boolean> = {
      users: (r) => r.id === gone,
      notifications: (r) => r.user_id === gone || String(r.text).includes(MARK),
      updates: (r) => r.user_id === gone && r.kind === "post",
      messages: (r) => r.from_id === gone || r.to_id === gone,
      voice_calls: (r) => r.caller_id === gone || r.callee_id === gone,
      call_signals: (r) => r.call_id === w.ring,
      blocks: (r) => r.user_id === gone || r.blocked_id === gone,
      gifts: (r) => r.from_id === gone,
      commissions: (r) => r.client_id === gone,
      review_invites: (r) => r.reviewer_id === gone,
      proof_checks: (r) => r.project_id === w.kite,
      team_pins: (r) => theirMessages.has(r.message_id as number),
      team_tasks: (r) => r.assignee_id === gone,
      team_signals: (r) => r.from_id === gone || r.to_id === gone,
      idea_votes: (r) => r.user_id === gone || theirIdeas.has(r.idea_id as number),
    };
    await w.remove();
    const after = w.rows(), wrong: string[] = [];
    for (const [at, r] of before) {
      if (JSON.stringify(after.get(at)) === JSON.stringify(r)) continue;
      const table = at.split("#")[0];
      if (!(mine[table] ? mine[table](r) : r.user_id === gone)) wrong.push(at);
    }
    for (const at of after.keys()) if (!before.has(at) && !at.startsWith("call_signals#")) wrong.push(`${at} (new)`);
    assert.deepEqual(wrong, []);
    assert.equal(w.files().filter((k) => w.all("SELECT 1 FROM messages WHERE file_key=?", k).length).length, 1, "a file between two people who stay is still there");
  });

for (const admin of [false, true])
test(`teammates' signed history, credit, credibility and skills read the same${admin ? " when an admin leaves" : ""}`, async () => {
  const w = await world();
  // An admin's tick is what confirms a skill on someone's solo project, and it weighs in full on a team's.
  const solo = Number(w.run("INSERT INTO projects (name, pitch, status, lead_id, pot, college_id, created_at, shipped_at) VALUES ('Heron','A weather vane','shipped',?,60,?,?,?)", w.id.mate, w.college, w.now() - 9999, w.now() - 3600).lastInsertRowid);
  w.run("INSERT INTO members (project_id, user_id, role, did) VALUES (?,?,'Builder','All of it')", solo, w.id.mate);
  if (admin) {
    w.run("INSERT INTO project_skills (project_id, skill) VALUES (?, 'soldering')", solo);
    w.run("INSERT INTO member_skills (project_id, user_id, skill, by_id) VALUES (?,?,'soldering',?)", solo, w.id.mate, w.id.gone);
    w.run("UPDATE users SET admin=1 WHERE id=?", w.id.gone);
  }
  const { compute, projectShares } = await import("../lib/credit");
  const { competency } = await import("../lib/skills");
  const { splitFlags } = await import("../lib/reviewers");
  const state = () => {
    const S = compute(), K = competency(S);
    return {
      people: OTHERS.map((who) => {
        const s = S.get(w.id[who])!;
        return {
          who, credit: s.credit, earned: s.earned, cred: s.cred.score, shipped: s.shipped, ledger: s.ledger, mates: [...s.mates].sort(),
          skills: [...(K.get(w.id[who])?.values() ?? [])].map((k) => [k.skill, k.score, k.band, k.conf.toFixed(3)]),
        };
      }),
      shares: [...projectShares(w.lantern)], flags: splitFlags(w.college),
      signed: ["members", "allocations", "vouches", "member_skills"].map((t) => w.all(`SELECT * FROM ${t} ORDER BY rowid`)),
      moved: w.all("SELECT project_id, MAX(created_at) t FROM updates GROUP BY project_id"),
    };
  };
  // The project page works out for itself which skills are confirmed.
  const Project = await page("projects/[id]/page.tsx");
  const onPage = async () => {
    w.as("mate", 0);
    return (await html(await Project({ params: Promise.resolve({ id: String(solo) }) }))).match(/<span class="chip ok">[^<]*/g);
  };
  const before = state(), drawn = await onPage();
  if (admin) assert.match(String(drawn), /soldering/i, "the tick shows before they leave");
  await w.remove();
  assert.deepEqual(state(), before);
  assert.deepEqual(await onPage(), drawn, "confirmed on the project page");
});

test("a ringing call ends, a new message does not inherit a pin, and the inbox stays empty", async () => {
  const w = await world();
  const sent = w.get("SELECT MAX(id) n FROM call_signals").n;
  await w.remove();
  assert.equal(w.get("SELECT 1 FROM voice_calls WHERE id=?", w.ring), undefined, "the call log");
  const signals = w.all("SELECT id, to_id, type FROM call_signals WHERE call_id=?", w.ring);
  assert.ok(signals.some((s) => s.id > sent && s.to_id === w.id.lead && s.type === "ended"), "the other side is told it ended");
  assert.ok(!signals.some((s) => s.type === "ring"), "nothing is left to ring");

  // SQLite hands a deleted newest row's id to the next row.
  w.run("DELETE FROM team_messages WHERE id>(SELECT id FROM team_messages WHERE text='Demo is Friday')");
  const { sendTeamMessage } = await import("../app/team-actions");
  const { pins, setPin, MAX_PINS } = await import("../lib/teamspace");
  w.as("mate");
  const next = await sendTeamMessage(w.kite, "Who has the tail?");
  assert.ok("message" in next);
  assert.deepEqual(pins(w.kite), []);
  assert.equal(w.get("SELECT by_id FROM team_pins WHERE project_id=?", w.kite).by_id, w.id.lead, "who pinned is still on record");
  for (let i = 1; i < MAX_PINS; i++) w.run("INSERT INTO team_pins (project_id, message_id, by_id, created_at) VALUES (?,?,?,?)", w.kite, -1000 - i, w.id.lead, w.now());
  assert.equal(setPin(w.kite, next.message.id, w.u("mate") as { id: number; name: string }, true), null, "pins let go of do not use up the limit");

  const { postComment } = await import("../app/actions");
  await w.act("fan", postComment, { id: w.kite, text: "Still flying on Friday?" });
  assert.equal(w.get("SELECT COUNT(*) n FROM notifications WHERE user_id=?", w.id.gone).n, 0);
  assert.ok(w.get("SELECT 1 FROM notifications WHERE user_id=? AND text LIKE '%Still flying%'", w.id.lead), "the rest of the team still hears");
});

test("pages read sensibly without the details and the posts", async () => {
  const w = await world();
  w.run("INSERT INTO calls (alum_id, title, about, amount, min_credit, college_id) VALUES (?,'Parts','',1000,0,?)", w.id.gone, w.college);
  w.run("INSERT INTO grants (project_id, alum_id, amount) VALUES (?,?,500)", w.kite, w.id.gone);
  await w.remove();
  const raw = (await w.shown()).join(" ");
  assert.doesNotMatch(raw, /class of (?:<!-- -->)*\s*(?:<\/|\.)/, "a year that is gone leaves no stub");
  for (const [, post] of raw.matchAll(/<div class="item post">(.*?)<\/div>/g)) assert.match(post, /Tail is sewn/, "a post that is gone leaves no empty line");
  const text = raw.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /Tail is sewn/, "other people's posts still show");
});

test("deleting cannot be undone, so an old sign-in stays dead", async () => {
  const w = await world();
  const { setSuspended } = await import("../app/actions");
  const { formOf } = await import("../lib/bridge");
  const { currentUser, sessionToken } = await import("../lib/auth");
  const otherDevice = sessionToken(w.id.gone, w.u("gone").session_v ?? 0);
  await w.remove();
  w.as("admin");
  // The admin page offers no Restore for a deleted account, but the form can be sent by hand.
  await setSuspended(formOf({ user: String(w.id.gone), back: "/admin" })).catch(() => {});
  assert.equal(w.u("gone").suspended, 1);
  jar.set("sid", otherDevice);
  assert.equal(await currentUser(), null);
});

test("whose words a notice quotes is never sent to a browser", async () => {
  const w = await world();
  assert.deepEqual((await w.shown()).flatMap((t, i) => (t.includes("author_id") ? [i] : [])), []);
});

/* ---------- telling writers apart in older notices ---------- */

/* Rows as the code before author_id wrote them, so each awkward case can be set up exactly. */
async function older() {
  const { db, run, get, TABLES } = await import("../lib/db");
  const { eraseAccount, eraseOrphans } = await import("../lib/erase");
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  const T = 1_790_000_000;
  const college = (slug: string) => Number(run("INSERT INTO colleges (slug, name, domains, status, created_at) VALUES (?,?,?,'active',?)", slug, slug, `${slug}.example`, T - 9999).lastInsertRowid);
  const home = college("home"), away = college("away");
  const person = (name: string, more: { college?: number; deleted?: number; alias?: string; sub?: string; created?: number } = {}) => {
    lastId++;
    run("INSERT INTO users (id, sub, name, alias, deleted, suspended, verified, onboarded, college_id, created_at) VALUES (?,?,?,?,?,?,1,1,?,?)", lastId, more.sub ?? (more.deleted ? `deleted:${lastId}:x` : `t:${lastId}`),
      more.deleted ? "Deleted user" : name, more.alias ?? null, more.deleted ?? 0, more.deleted ?? 0, more.college ?? home, more.created ?? T - 9000);
    return lastId;
  };
  const reader = person("Runa Coldharbour");
  return {
    T, home, away, reader, run, get, person,
    project(name: string, team: number[], where = home) {
      const p = Number(run("INSERT INTO projects (name, pitch, lead_id, college_id, created_at) VALUES (?,'x',?,?,?)", name, team[0], where, T - 8000).lastInsertRowid);
      for (const id of team) run("INSERT INTO members (project_id, user_id) VALUES (?,?)", p, id);
      return p;
    },
    comment: (p: number, by: number, text: string, at = T) => run("INSERT INTO comments (project_id, user_id, text, created_at) VALUES (?,?,?,?)", p, by, text, at),
    update: (p: number, by: number, text: string, kind = "post", at = T) => run("INSERT INTO updates (project_id, user_id, kind, text, created_at) VALUES (?,?,?,?,?)", p, by, kind, text, at),
    asked(p: number, by: number, note: string, title = "Builder") {
      const role = Number(run("INSERT INTO roles (project_id, title) VALUES (?,?)", p, title).lastInsertRowid);
      run("INSERT INTO requests (role_id, project_id, user_id, note, status) VALUES (?,?,?,?,'declined')", role, p, by, note);
    },
    note: (text: string, href: string, at = T, to = reader) => Number(run("INSERT INTO notifications (user_id, text, href, created_at) VALUES (?,?,?,?)", to, text, href, at).lastInsertRowid),
    has: (id: number) => !!get("SELECT 1 FROM notifications WHERE id=?", id),
    erase: (id: number) => db.transaction(() => eraseAccount(db, id))(),
    sweep: () => db.transaction(() => eraseOrphans(db))(),
  };
}

test("older notices: the same words from two people, and only the leaving person's go", async () => {
  const b = await older();
  const gone = b.person("Pim Larkspur"), stays = b.person("Odo Fennick"), lead = b.person("Una Brackwater");
  const p = b.project("Kite", [lead, gone, stays]);
  const q = `/projects/${p}`;
  b.comment(p, gone, "Can I help?");
  b.comment(p, stays, "Can I help?");
  b.comment(p, gone, "Yes", b.T + 100);
  b.comment(p, stays, "Yes", b.T + 130);
  b.asked(p, gone, "Keen");
  b.asked(p, stays, "Keen");
  b.update(p, gone, "Sent for review", "post", b.T + 200);
  b.update(p, lead, "Sent for review", "event", b.T + 260);
  const go = [
    b.note("Pim Larkspur asked about Kite: Can I help?", `${q}#questions`), b.note("Kite replied: Yes", `${q}#questions`, b.T + 101),
    b.note('Pim Larkspur asked to join Kite as Builder: "Keen"', `${q}#requests`), b.note("Kite: Sent for review", q, b.T + 200),
  ];
  const stay = [
    b.note("Odo Fennick asked about Kite: Can I help?", `${q}#questions`), b.note("Kite replied: Yes", `${q}#questions`, b.T + 130),
    b.note('Odo Fennick asked to join Kite as Builder: "Keen"', `${q}#requests`), b.note("Kite: Sent for review", q, b.T + 260),
  ];
  b.erase(gone);
  assert.deepEqual(go.map(b.has), go.map(() => false), "theirs");
  assert.deepEqual(stay.map(b.has), stay.map(() => true), "someone else's");
});

test("older notices: renamed projects, names inside names, and wordings that only look alike", async () => {
  const b = await older();
  const gone = b.person("Pim Larkspur (fake)", { sub: "demo:pim" }), longer = b.person("Pim Larkspur-Hale"), lead = b.person("Una Brackwater");
  const p = b.project("Why I asked about rivers", [lead, gone]), other = b.project("Otter", [lead]);
  const q = `/projects/${p}`, o = `/projects/${other}`;
  b.update(p, lead, "Renamed from Streams", "event", b.T + 50);
  b.comment(p, gone, "See the map");
  b.update(p, gone, "Map is up");
  b.comment(other, longer, "Where is it: the pond?");
  b.comment(other, gone, "the pond?", b.T - 5);
  const go = [
    b.note("Streams replied: See the map", `${q}#questions`), b.note("Streams: Map is up", q),
    b.note("Why I asked about rivers replied: See the map", `${q}#questions`), // a reply, though it reads like a question
    b.note("Pim Larkspur asked about Otter: the pond?", `${o}#questions`, b.T - 5), // from before "(fake)" was added to the name
    b.note('Pim Larkspur (fake) asked to join Otter as Scout: "Let me in"', `${o}#requests`), // the request was withdrawn
  ];
  const stay = [
    b.note("Pim Larkspur-Hale asked about Otter: Where is it: the pond?", `${o}#questions`),
    b.note('Pim Larkspur-Hale asked to join Otter as Scout: "Let me in"', `${o}#requests`),
    b.note("Pim Larkspur (fake) asked to join Otter as Scout", `${o}#requests`), // no note in it
    b.note("Una Brackwater marked a payment as sent: Map is up", q),
    b.note("Your evidence was verified: Odo says you were on their team at X", `/u/${b.reader}?tab=work#evidence`),
  ];
  b.erase(gone);
  assert.deepEqual(go.map(b.has), go.map(() => false), "theirs");
  assert.deepEqual(stay.map(b.has), stay.map(() => true), "someone else's");
  assert.equal(b.get("SELECT name FROM users WHERE id=?", gone).name, "Deleted user", "a deleted fake person is not marked again");
});

test("older notices with no record: another community, a newer account, and other people's are left", async () => {
  const b = await older();
  b.person("", { deleted: 1 });
  const lead = b.person("Una Brackwater"), twin = b.person("Wes Harlowe"), far = b.project("Far", [lead], b.away), p = b.project("Kite", [lead]);
  const go = [b.note("Lio Marsh asked about Kite: Is it heavy?", `/projects/${p}#questions`), b.note("New feedback (an idea): Dark mode please", "/admin/feedback")];
  const named = b.note("Wes Harlowe asked about Kite: How high?", `/projects/${p}#questions`);
  const stay = [
    named,
    b.note("Lio Marsh asked about Far: Is it heavy?", `/projects/${far}#questions`), // nobody was deleted in that community
    b.note("Lio Marsh asked about Kite: Too early", `/projects/${p}#questions`, b.T - 9500), // before that account existed
    b.note("Kite replied: Not very", `/projects/${p}#questions`), // no deleted account was ever on that team
  ];
  const { kept } = b.sweep();
  assert.deepEqual(go.map(b.has), go.map(() => false), "could only be a deleted account's");
  assert.deepEqual(stay.map(b.has), stay.map(() => true), "left alone");
  assert.deepEqual(kept, [named], "a namesake who is still here is listed, and kept");
  assert.equal(b.get("SELECT author_id FROM notifications WHERE id=?", named).author_id, twin);
  assert.ok(b.get("SELECT 1 FROM users WHERE id=? AND deleted=0", twin));
});

test("older notices: namesakes are told apart by every word the notice holds", async () => {
  const b = await older();
  const gone = b.person("Pim Larkspur"), stays = b.person("Pim Larkspur"), lead = b.person("Una Brackwater");
  const p = b.project("Kite", [lead]);
  const question = "Does it need a licence to fly near the airfield ".padEnd(90, "?"), note = "I have flown kites on every beach along this coast ".padEnd(120, "!");
  b.comment(p, stays, question);
  b.asked(p, stays, note);
  b.comment(p, gone, "Another question");
  const stay = [
    b.note(`Pim Larkspur asked about Kite: ${question.slice(0, 57)}...`, `/projects/${p}#questions`),
    b.note(`Pim Larkspur asked to join Kite as Builder: "${note.slice(0, 77)}..."`, `/projects/${p}#requests`),
  ];
  b.erase(gone);
  assert.deepEqual(stay.map(b.has), [true, true]);
});

test("older notices: the team's replies and events, and the name before the moment", async () => {
  const b = await older();
  const gone = b.person("Anon 48213097", { alias: "Anon 48213097" }), stays = b.person("Anon 31112223", { alias: "Anon 31112223" }), lead = b.person("Una Brackwater");
  const p = b.project("Kite", [lead]);
  b.comment(p, lead, "Yes", b.T - 1);
  b.comment(p, gone, "Yes"); // nearer, and not on the team
  b.update(p, gone, "Shipped with a pot of 60", "event");
  b.comment(p, stays, "How high?", b.T - 1);
  b.comment(p, gone, "How high?");
  const stay = [
    b.note("Kite replied: Yes", `/projects/${p}#questions`), b.note("Kite: Shipped with a pot of 60", `/projects/${p}`),
    b.note("Anon 31112223 asked about Kite: How high?", `/projects/${p}#questions`),
  ];
  b.erase(gone);
  assert.deepEqual(stay.map(b.has), [true, true, true]);
});

test("older notices with no record: a real name, an earlier alias, a reply and feedback", async () => {
  const b = await older();
  const gone = b.person("Anon 48213097", { alias: "Anon 48213097" }), stays = b.person("Odo Fennick"), lead = b.person("Una Brackwater"), far = b.person("Esa Thornby", { college: b.away });
  b.run("UPDATE users SET real_name='Pim Larkspur' WHERE id=?", gone);
  const p = b.project("Kite", [lead, gone]), o = b.project("Otter", [lead]);
  b.comment(o, stays, "When is it?"); // the same words from someone with another name
  const go = [
    b.note("Pim Larkspur asked about Otter: Is it dry?", `/projects/${o}#questions`),
    b.note("Anon 77001122 asked about Otter: Is it wet?", `/projects/${o}#questions`),
    b.note("Pim Larkspur asked about Otter: When is it?", `/projects/${o}#questions`),
    b.note("Kite replied: Taken down since", `/projects/${p}#questions`),
  ];
  b.erase(gone);
  assert.deepEqual(go.map(b.has), go.map(() => false));
  b.person("", { deleted: 1 });
  const elsewhere = b.note("New feedback (an idea): Sound on calls", "/admin/feedback", b.T, far);
  b.sweep();
  assert.ok(!b.has(elsewhere), "feedback goes to site admins of any community");
});

test("older notices: a line that holds an id says whose it is", async () => {
  const b = await older();
  const gone = b.person("Pim Larkspur"), stays = b.person("Pim Larkspur"), lead = b.person("Una Brackwater");
  const p = b.project("Kite", [lead]);
  b.comment(p, gone, "Can I help?");
  const line = (by: number) => {
    const id = b.note("{name} asked about Kite: Can I help?", `/projects/${p}#questions`);
    b.run("UPDATE notifications SET actor_id=? WHERE id=?", by, id);
    return id;
  };
  const go = line(gone), stay = line(stays);
  b.erase(gone);
  assert.deepEqual([b.has(go), b.has(stay)], [false, true]);
});

for (const reverse of [false, true])
  test(`clean-up of two accounts deleted before${reverse ? ", the other way round" : ""}`, async () => {
    const b = await older();
    const pim = b.person("", { deleted: 1 }), odo = b.person("", { deleted: 1 }), lead = b.person("Una Brackwater");
    const p = b.project("Kite", [lead, pim, odo]);
    b.update(p, pim, "Wings are on");
    b.update(p, odo, "Tail is on");
    b.asked(p, odo, "Keen");
    const go = [b.note("Kite: Wings are on", `/projects/${p}`), b.note("Kite: Tail is on", `/projects/${p}`), b.note('Odo Fennick asked to join Kite as Builder: "Keen"', `/projects/${p}#requests`)];
    const stay = b.note("Kite: Shipped with a pot of 60", `/projects/${p}`);
    for (const id of reverse ? [odo, pim] : [pim, odo]) b.erase(id);
    b.sweep();
    assert.deepEqual(go.map(b.has), go.map(() => false));
    assert.ok(b.has(stay));
  });

test("clean-up: a proof check run since goes only if it still links the account", async () => {
  const b = await older();
  const gone = b.person("", { deleted: 1 }), lead = b.person("Una Brackwater");
  const p = b.project("Kite", [lead, gone]);
  const report = (login: string | null) => Number(b.run("INSERT INTO proof_checks (project_id, by_id, report, created_at) VALUES (?,?,?,?)", p, lead,
    JSON.stringify({ members: [{ userId: gone, login, matchedBy: null }, { userId: lead, login: "una", matchedBy: "link" }] }), b.T).lastInsertRowid);
  const linked = report("pim"), unlinked = report(null);
  b.erase(gone);
  assert.equal(b.get("SELECT 1 FROM proof_checks WHERE id=?", linked), undefined);
  assert.ok(b.get("SELECT 1 FROM proof_checks WHERE id=?", unlinked));

  const leaving = b.person("Pim Larkspur");
  b.run("INSERT INTO members (project_id, user_id) VALUES (?,?)", p, leaving);
  b.erase(leaving);
  assert.equal(b.get("SELECT 1 FROM proof_checks WHERE id=?", unlinked), undefined, "deleting takes every report on their projects");
});

/* ---------- accounts deleted before ---------- */

const script = path.join(process.cwd(), "scripts", "clean-deleted.js");
function clean(...args: string[]) {
  const r = spawnSync(process.execPath, [script, process.env.DATABASE_PATH!, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
}
let backups = 0;
const backupDir = () => `${process.env.DATABASE_PATH}.backup-${++backups}`;

/* What deleteAccount did before lib/erase.js, statement for statement. */
async function deletedBefore(w: World) {
  const { db } = await import("../lib/db");
  const { remove } = await import("../lib/files");
  const id = w.id.gone, me = w.u("gone");
  db.transaction(() => {
    w.run(`UPDATE users SET name='Deleted user', email=NULL, college_email=NULL, picture=NULL, about='', skills='', resume=NULL,
      github='', linkedin='', website='', sub=?, admin=0, super=0, email_notes=0, open_to_join=0, deleted=1, suspended=1 WHERE id=?`, `deleted:${id}:earlier`, id);
    for (const f of w.all("SELECT file_key FROM evidence WHERE user_id=? AND file_key IS NOT NULL", id)) remove(f.file_key);
    if (me.photo_key) remove(me.photo_key);
    w.run("UPDATE users SET photo_key=NULL, photo_mime=NULL, real_name=NULL, real_picture=NULL, alias=NULL, anon=0 WHERE id=?", id);
    for (const t of ["identities", "codes", "notifications", "claims", "evidence", "club_members", "comments", "follows", "feedback", "trusted_devices", "login_codes", "project_seen", "activity", "push_subs", "team_reads", "team_call_people"])
      w.run(`DELETE FROM ${t} WHERE user_id=?`, id);
    for (const f of w.all("SELECT file_key FROM messages WHERE (from_id=? OR to_id=?) AND file_key IS NOT NULL", id, id)) remove(f.file_key);
    for (const f of w.all("SELECT file_key FROM team_messages WHERE user_id=? AND file_key IS NOT NULL", id)) remove(f.file_key);
    w.run("DELETE FROM messages WHERE from_id=? OR to_id=?", id, id);
    w.run("DELETE FROM team_messages WHERE user_id=?", id);
    w.run("DELETE FROM commission_apps WHERE user_id=? AND status='pending'", id);
    w.run("DELETE FROM requests WHERE user_id=? AND status='pending'", id);
    w.run("UPDATE commissions SET status='cancelled' WHERE client_id=? AND status='open'", id);
    w.run("DELETE FROM review_invites WHERE reviewer_id=?", id);
    w.run("DELETE FROM blocks WHERE user_id=? OR blocked_id=?", id, id);
    w.run("DELETE FROM proof_checks WHERE project_id IN (SELECT project_id FROM members WHERE user_id=?)", id);
    w.run("DELETE FROM team_signals WHERE to_id=? OR from_id=?", id, id);
    w.run("UPDATE team_tasks SET assignee_id=NULL WHERE assignee_id=?", id);
  })();
}

for (const [label, opts] of [["named", {}], ["anonymous", { anonymous: "before" }], ["all in one second", { step: 0 }]] as [string, Opts][])
  test(`clean-up of an account deleted before: ${label}`, async () => {
    const w = await world(opts);
    w.asOldRows();
    await deletedBefore(w);
    assert.ok(marked(w).length, "there is something to clean up");
    const r = clean("--apply", "--backup", backupDir());
    assert.equal(r.code, 0, r.out);
    await assertErased(w, label);
    assert.equal(w.get("SELECT COUNT(*) n FROM team_pins WHERE message_id>0").n, 0, "a pin of their message lets go of its id");
    const clean2 = w.rows();
    const again = clean("--apply", "--backup", backupDir());
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /\b0 rows/);
    assert.deepEqual(w.rows(), clean2, "a second run changes nothing");
  });

test("clean-up: a dry run changes nothing, and neither run prints names or words", async () => {
  const w = await world();
  w.asOldRows();
  await deletedBefore(w);
  const rows = w.rows(), files = w.files();
  const dry = clean();
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, /Dry run/);
  assert.deepEqual(w.rows(), rows);
  assert.deepEqual(w.files(), files);
  const wet = clean("--apply", "--backup", backupDir());
  for (const out of [dry.out, wet.out]) for (const word of [MARK, "example", ...Object.values(CAST).flatMap((n) => n.split(" ")), "Is it open", "Kite"]) assert.ok(!out.includes(word), `printed ${word}`);
  assert.equal(dry.out.match(/(\d+) rows/)?.[1], wet.out.match(/(\d+) rows/)?.[1], "the dry run counts what applying changes");
});

test("clean-up: applying needs a new backup, which holds the rows and files it takes away", async () => {
  const w = await world();
  w.asOldRows();
  await deletedBefore(w);
  const rows = w.rows();
  assert.match(clean("--apply").out, /needs --backup/, "no backup named");
  const taken = backupDir();
  fs.mkdirSync(taken);
  assert.match(clean("--apply", "--backup", taken).out, /never written over/);
  assert.deepEqual(w.rows(), rows);

  const shared = w.all("SELECT files FROM shares WHERE user_id=?", w.id.gone).flatMap((r) => JSON.parse(r.files).map((f: { key: string }) => f.key));
  const dir = backupDir();
  assert.equal(clean("--apply", "--backup", dir).code, 0);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, "connect.db")).mode & 0o777, 0o600);
  const Database = (await import("better-sqlite3")).default;
  const copy = new Database(path.join(dir, "connect.db"), { readonly: true });
  assert.equal(copy.pragma("quick_check", { simple: true }), "ok");
  assert.equal((copy.prepare("SELECT COUNT(*) n FROM notifications").get() as { n: number }).n, [...rows.keys()].filter((k) => k.startsWith("notifications#")).length);
  copy.close();
  for (const key of shared) assert.ok(fs.existsSync(path.join(dir, "uploads", key)), "the file is in the backup");
});

test("clean-up: people who stay keep their notices, with or without a record", async () => {
  const w = await world();
  const { postComment, deleteComment, sendFeedback } = await import("../app/actions");
  await w.act("fan", postComment, { id: w.kite, text: "Asked, then removed" });
  await w.act("fan", deleteComment, { comment: w.get("SELECT id FROM comments ORDER BY id DESC").id });
  await w.act("fan", sendFeedback, { kind: "idea", text: "Please add a dark mode" });
  w.asOldRows();
  await deletedBefore(w);
  const kept = () => w.all("SELECT * FROM notifications WHERE user_id<>? AND text NOT LIKE ? ORDER BY id", w.id.gone, `%${MARK}%`);
  const before = kept();
  assert.equal(clean("--apply", "--backup", backupDir()).code, 0);
  const read = (rows: { id: number; text: string }[]) => rows.map((r) => [r.id, r.text]);
  assert.deepEqual(read(kept()), read(before));
  // Whatever takes the names out of these lines later, a second run still leaves them.
  w.run("UPDATE notifications SET text='Someone'||substr(text, instr(text, ' asked')) WHERE text LIKE 'Ivo Marrowgate asked about%'");
  const renamed = kept();
  assert.equal(clean("--apply", "--backup", backupDir()).code, 0);
  assert.deepEqual(kept(), renamed);
});

test("clean-up: on a database the fixed app has not opened, only a dry run works", async () => {
  const w = await world();
  w.asOldRows();
  await deletedBefore(w);
  const { db } = await import("../lib/db");
  const old = `${process.env.DATABASE_PATH}.before`;
  await db.backup(old);
  const Database = (await import("better-sqlite3")).default;
  const d = new Database(old);
  d.exec("ALTER TABLE notifications DROP COLUMN author_id; ALTER TABLE users DROP COLUMN was_admin");
  d.close();
  const on = (...args: string[]) => spawnSync(process.execPath, [script, old, ...args], { encoding: "utf8" });
  const dry = on();
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /[1-9]\d* rows would be/);
  const dir = backupDir(), wet = on("--apply", "--backup", dir);
  assert.notEqual(wet.status, 0);
  assert.match(wet.stderr, /Deploy it first/);
  assert.ok(!fs.existsSync(dir));
});

test("clean-up: with no deleted account there is nothing to do", async () => {
  const w = await world();
  w.asOldRows();
  const r = clean();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\b0 rows/);
});
