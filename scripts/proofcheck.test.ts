/* Tests for the AI proof check. GitHub, the website and Gemini are stand-ins: nothing leaves this machine.
   Run with: npm test. Uses a throwaway database, never the real one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "connect-proof-")), "test.db");

const T0 = Math.floor(Date.UTC(2026, 9, 1) / 1000); // 1 Oct 2026
const repo = (over: Record<string, unknown> = {}) => ({
  url: "https://github.com/riya/attend", full: "riya/attend", ok: true, fork: false, parent: null,
  createdAt: T0 + 86400, pushedAt: T0 + 40 * 86400, languages: [{ name: "C++", pct: 81 }, { name: "Python", pct: 19 }],
  contributors: [
    { login: "riya", name: null, email: null, commits: 60, bot: false },
    { login: null, name: "Arjun M", email: "arjun@college.edu", commits: 20, bot: false },
    { login: "meera-dev", name: null, email: null, commits: 10, bot: false },
    { login: "stranger", name: null, email: null, commits: 10, bot: false },
    { login: "dependabot[bot]", name: null, email: null, commits: 5, bot: true },
    { login: "acme-release-bot", name: null, email: null, commits: 7, bot: false },
  ],
  totalCommits: 105,
  recent: [
    { login: "riya", name: "Riya Patil", email: "riya@users.noreply.github.com", at: T0 + 30 * 86400, message: "Add RFID reader driver" },
    { login: "meera-dev", name: "Meera Shah", email: "m@personal.example", at: T0 + 20 * 86400, message: "Attendance export to CSV" },
    { login: null, name: "Arjun M", email: "arjun@college.edu", at: T0 + 10 * 86400, message: "Dashboard layout" },
  ],
  readme: "# Attend\nRFID attendance for classrooms.",
  ...over,
});
const team = [
  { userId: 1, name: "Riya Patil", emails: ["riya@college.edu"], login: "riya", role: "Lead", did: "Firmware and reader driver" },
  { userId: 2, name: "Arjun Mane", emails: ["arjun@college.edu"], login: null, role: "Frontend", did: "Dashboard" },
  { userId: 3, name: "Meera Shah", emails: ["meera@college.edu"], login: null, role: "Data", did: "CSV export" },
];

test("GitHub links: repos are recognised, everything else is not", async () => {
  const { parseRepo, githubLogin } = await import("../lib/github");
  assert.deepEqual(parseRepo("https://github.com/riya/attend"), { owner: "riya", repo: "attend" });
  assert.deepEqual(parseRepo("https://github.com/riya/attend.git"), { owner: "riya", repo: "attend" });
  assert.deepEqual(parseRepo("https://www.github.com/riya/attend/tree/main/src"), { owner: "riya", repo: "attend" });
  assert.equal(parseRepo("https://github.com/riya"), null);
  assert.equal(parseRepo("https://github.com/orgs/acme/people"), null);
  assert.equal(parseRepo("https://gitlab.com/riya/attend"), null);
  assert.equal(parseRepo("not a link"), null);
  assert.equal(githubLogin("https://github.com/riya-p"), "riya-p");
  assert.equal(githubLogin("github.com/riya/"), "riya");
  assert.equal(githubLogin("@riya"), "riya");
  assert.equal(githubLogin("riya patil"), null);
  assert.equal(githubLogin(""), null);
});

test("sources: the live link first, repos, videos, and links Connect cannot read", async () => {
  const { sources } = await import("../lib/proofcheck");
  const s = sources([
    { url: "https://github.com/riya/attend" }, { url: "https://github.com/riya/attend/" }, { url: "https://youtu.be/abc123" },
    { url: "https://www.figma.com/file/xyz" }, { url: "https://docs.google.com/document/d/1" }, { url: "https://attend.example.com" },
  ], "https://attend.example.com/");
  assert.deepEqual(s.repos, [{ owner: "riya", repo: "attend" }], "the same repo twice counts once");
  assert.deepEqual(s.sites, ["https://attend.example.com/"], "the live link, once");
  assert.deepEqual(s.videos, ["https://youtu.be/abc123"]);
  assert.deepEqual(s.unread, ["a Figma file", "a Google Drive file"]);
});

test("commits are matched to teammates by GitHub profile, then email, then name; bots never count", async () => {
  const { matchTeam } = await import("../lib/proofcheck");
  const { members, outsiders, total } = matchTeam(team, [repo() as never]);
  assert.equal(total, 100, "the bots' commits are left out, including a release bot GitHub does not mark as one");
  const [riya, arjun, meera] = members;
  assert.equal(riya.commits, 60); assert.equal(riya.matchedBy, "GitHub profile");
  assert.equal(arjun.commits, 20); assert.equal(arjun.matchedBy, "email");
  assert.equal(meera.commits, 10); assert.equal(meera.matchedBy, "name", "her GitHub account committed under her full name");
  assert.deepEqual(outsiders.map((o) => [o.who, o.commits]), [["stranger", 10]]);
  assert.equal(riya.lastAt, T0 + 30 * 86400);
  assert.equal(riya.share, 0.6);
});

test("a first name alone never matches: two people can share it", async () => {
  const { matchTeam } = await import("../lib/proofcheck");
  const r = repo({ contributors: [{ login: null, name: "Riya", email: null, commits: 9, bot: false }], recent: [] });
  const { members, outsiders } = matchTeam([{ ...team[0], login: null, name: "Riya" }], [r as never]);
  assert.equal(members[0].commits, 0);
  assert.equal(outsiders[0].who, "Riya");
});

test("automatic checks flag a fork, a one-go upload, an old repo, a missing README and code by outsiders", async () => {
  const { matchTeam, autoChecks } = await import("../lib/proofcheck");
  const raw = repo({
    fork: true, parent: "someone/attendance-system", createdAt: T0 - 400 * 86400, readme: undefined, totalCommits: 3,
    contributors: [{ login: "stranger", name: null, email: null, commits: 3, bot: false }],
    recent: [1, 2, 3].map((i) => ({ login: "stranger", name: "S", email: "s@x.example", at: T0 + i * 60, message: "upload" })),
  });
  const withGit = team.map((m) => ({ ...m, login: m.login ?? m.name.split(" ")[0].toLowerCase() }));
  const { members, outsiders, total, repoTeam } = matchTeam(withGit, [raw as never]);
  const summary = [{ url: raw.url, full: raw.full, ok: true, fork: true, parent: raw.parent, createdAt: raw.createdAt as number, pushedAt: raw.pushedAt as number,
    totalCommits: 3, teamCommits: repoTeam[raw.full], sinceStart: 0, hasReadme: false }];
  const checks = autoChecks({ name: "Attend", created_at: T0 }, summary, [raw as never],
    [{ url: "https://attend.example.com", ok: true, status: 200, note: "Answered", appShell: true }], [], ["a Figma file"], members, outsiders, total);
  const has = (status: string, re: RegExp) => assert.ok(checks.some((c) => c.status === status && re.test(c.text)), `expected ${status}: ${re}\n${JSON.stringify(checks, null, 1)}`);
  has("bad", /fork\) of someone\/attendance-system\. 0 of its commits/);
  has("warn", /only 3 commits/);
  has("warn", /within one day/);
  has("warn", /long before this project started/);
  has("warn", /no README/);
  has("bad", /Only 0% of the commits are by this team\. Most are by Committer 1 \(100%\)/);
  has("unknown", /builds itself in the browser/);
  has("unknown", /cannot read a Figma file/);
});

test("Gemini's answer is checked before it is shown", async () => {
  const { parseAi } = await import("../lib/proofcheck");
  const good = parseAi('```json\n{"summary":"Code matches.","claims":[{"claim":"Pitch: RFID attendance","evidence":"commit \\"Add RFID reader driver\\"","status":"supported"},{"claim":"Member 2: dashboard","evidence":"20 commits","status":"maybe"}],"questions":["Who wrote the CSV export?"]}\n```');
  assert.ok(good);
  assert.equal(good!.claims.length, 2);
  assert.equal(good!.claims[1].status, "unclear", "an unknown status falls back to unclear");
  assert.equal(parseAi("not json"), null);
  assert.equal(parseAi('{"summary":"","claims":[],"questions":[]}'), null, "an empty answer counts as none");
});

test("reading a page: title, description, headings and text, with scripts left out", async () => {
  const { pageFacts } = await import("../lib/live");
  const f = pageFacts(`<html><head><title>Attend &amp; Track</title><meta content="RFID attendance for classrooms" name="description">
    <script>window.secret = "do not read me"</script><style>.x{}</style></head>
    <body><h1>Attend</h1><p>Tap your card &mdash; done.</p><script>alert(1)</script></body></html>`);
  assert.equal(f.title, "Attend & Track");
  assert.equal(f.description, "RFID attendance for classrooms");
  assert.deepEqual(f.headings, ["Attend"]);
  assert.match(f.text!, /Tap your card — done\./);
  assert.ok(!/secret|alert/.test(f.text!));
  assert.equal(f.appShell, false);
  assert.equal(pageFacts('<html><head><title>App</title></head><body><div id="root"></div><script type="module" src="/a.js"></script></body></html>').appShell, true);
});

test("the whole check: saves a report, and never sends a teammate's name or email to Gemini", async () => {
  const { run, now, TABLES } = await import("../lib/db");
  const { checkProof, latestCheck } = await import("../lib/proofcheck");
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  for (const m of team)
    run("INSERT INTO users (id, sub, name, email, college_email, github, verified, onboarded, created_at) VALUES (?,?,?,?,?,?,1,1,?)",
      m.userId, `t:${m.userId}`, m.name, m.emails[0].replace("college", "gmail"), m.emails[0], m.login ? `https://github.com/${m.login}` : "", now());
  const pid = Number(run("INSERT INTO projects (name, pitch, status, lead_id, created_at) VALUES ('Attend','RFID attendance for classrooms','review',1,?)", T0).lastInsertRowid);
  for (const m of team) run("INSERT INTO members (project_id, user_id, role, did) VALUES (?,?,?,?)", pid, m.userId, m.role, m.did);
  run("INSERT INTO milestones (project_id, title, done) VALUES (?, 'Reader works', 1)", pid);
  run("INSERT INTO proofs (project_id, label, url) VALUES (?, 'Repo', 'https://github.com/riya/attend'), (?, 'Demo', 'https://youtu.be/abc123')", pid, pid);

  let sent = "";
  const answer = { summary: "Member 1 wrote most of the code.", claims: [{ claim: "Member 2: dashboard", evidence: "20 commits by email", status: "supported" }], questions: ["Can Member 3 show the export?"] };
  const deps = {
    readRepo: async () => repo() as never,
    readSite: async () => { throw new Error("no site in this test"); },
    readVideo: async (url: string) => ({ url, ok: true, title: "Attend demo", channel: "Riya" }),
    ask: async (_system: string, user: string) => { sent = user; await new Promise((r) => setTimeout(r, 20)); return { text: JSON.stringify(answer) }; },
  };
  const [first, second] = await Promise.all([checkProof(pid, 1, deps), checkProof(pid, 1, deps)]);
  assert.ok(first.id, JSON.stringify(first));
  assert.match(second.error ?? "", /already running/, "two checks of one project never run at once");
  for (const m of team) {
    assert.ok(!sent.includes(m.name), `${m.name} was sent to Gemini`);
    for (const e of m.emails) assert.ok(!sent.includes(e), `${e} was sent to Gemini`);
  }
  assert.ok(sent.includes("Member 2") && sent.includes("Dashboard"), "roles and claims go, as Member N");
  const saved = latestCheck(pid)!;
  assert.equal(saved.report!.ai?.claims[0].status, "supported");
  assert.equal(saved.report!.members[1].commits, 20);
  assert.ok(saved.report!.checks.some((c) => /Demo video: “Attend demo”/.test(c.text)));

  // Gemini down: the automatic checks are still saved, with the reason.
  await checkProof(pid, 1, { ...deps, ask: async () => ({ error: "Gemini is very busy right now. Try again in a minute." }) });
  const down = latestCheck(pid)!.report!;
  assert.equal(down.ai, undefined);
  assert.match(down.aiError!, /busy/);
  assert.ok(down.checks.length > 0);

  // Nothing to read: no check.
  run("DELETE FROM proofs WHERE project_id=?", pid);
  assert.match((await checkProof(pid, 1, deps)).error ?? "", /nothing for the check to read/);
});

test("GitHub's hourly limit is reported as a limit, not as a missing repo", async () => {
  const { readRepo } = await import("../lib/github");
  const limited = async () => new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(T0) } });
  const r = await readRepo("riya", "attend", limited);
  assert.equal(r.ok, false); assert.equal(r.limited, true); assert.match(r.error!, /hourly limit/);
  const gone = await readRepo("riya", "nope", async () => new Response("{}", { status: 404 }));
  assert.equal(gone.limited, undefined); assert.match(gone.error!, /Not found, or private/);
});

/* ---------- anonymous mode: the check never unmasks anyone ----------
   An invented project whose every public trace names Orla Vexmoor: commits, the repo's owner and the one it was forked
   from, README, commit messages, live site, video channel and a link Connect will not open. */

const ORLA = { name: "Orla Vexmoor", login: "ovx-zephyr", email: "orla.vexmoor@mail.example" };
/* What would give Orla away, and the committer outside the team, who could be taken for Orla. */
const GIVEAWAYS = ["orla", "vexmoor", "ovx-zephyr", "zephyrine", "zz-stranger"];
const giveaways = (text: string) => GIVEAWAYS.filter((g) => text.toLowerCase().includes(g));

type Author = { login: string | null; name: string; email: string };
type Kite = { author?: (shownName: string) => Author; github?: boolean; commits?: number[]; joined?: boolean; fork?: boolean };
/* The ways Orla's commits can be told apart. */
const WAYS: [how: string, kite: Kite][] = [
  ["real name", { author: () => ({ login: null, name: ORLA.name, email: "ov@home.example" }) }],
  ["GitHub profile", { author: () => ({ login: ORLA.login, name: "Zephyrine", email: "z@home.example" }), github: true }],
  ["sign-in email", { author: () => ({ login: null, name: "Zephyrine", email: ORLA.email }) }],
  ["real name on an account's commits", { author: () => ({ login: ORLA.login, name: ORLA.name, email: "ov@home.example" }) }],
  ["alias", { author: (shownName) => ({ login: null, name: shownName, email: "a@home.example" }) }],
];
const UNMATCHED: Kite = { author: () => ({ login: ORLA.login, name: "Zephyrine", email: "z@home.example" }) };

async function kite({ author = WAYS[0][1].author!, github = false, commits = [30, 60, 10], joined = true, fork = true }: Kite = {}) {
  const { all, get, run, now, TABLES } = await import("../lib/db");
  const { setAnonymous } = await import("../lib/identity");
  const { readRepo } = await import("../lib/github");
  const { pageFacts } = await import("../lib/live");
  const { checkProof } = await import("../lib/proofcheck");
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  for (const [id, name, email, gh] of [[1, "Bram Teskal", "bram@mail.example", "https://github.com/bteskal"], [2, ORLA.name, ORLA.email, github ? `https://github.com/${ORLA.login}` : ""]] as const)
    run("INSERT INTO users (id, sub, name, email, github, verified, onboarded, created_at) VALUES (?,?,?,?,?,1,1,?)", id, `t:${id}`, name, email, gh, now());
  const pid = Number(run("INSERT INTO projects (name, pitch, status, lead_id, live_url, created_at) VALUES ('Kite','A kite that maps wind','review',1,'https://orla-vexmoor.example.com',?)", T0).lastInsertRowid);
  const join = (id: number) => void run("INSERT INTO members (project_id, user_id, role, did) VALUES (?,?,'Builder','Built part of it')", pid, id);
  join(1);
  if (joined) join(2);
  for (const url of [`https://github.com/${ORLA.login}/kite`, "https://youtu.be/kite123", "http://ovx-zephyr.example.com"])
    run("INSERT INTO proofs (project_id, label, url) VALUES (?, 'Proof', ?)", pid, url);

  const day = (n: number) => new Date((T0 + n * 86400) * 1000).toISOString();
  const githubApi = async (url: string) => {
    const who: Author[] = [{ login: "bteskal", name: "Bram T", email: "bt@home.example" }, author(get("SELECT name FROM users WHERE id=2")!.name), { login: "zz-stranger", name: "Zz", email: "zz@home.example" }];
    const messages = ["Add wind sensor", `Merge pull request #1 from ${ORLA.login}/kite`, "Fix typo"];
    if (url.includes("/contributors")) return Response.json(who.map((a, i) => ({ contributions: commits[i], ...(a.login ? { login: a.login, type: "User" } : { name: a.name, email: a.email, type: "Anonymous" }) })));
    if (url.includes("/commits")) return Response.json(who.map((a, i) => ({ author: a.login ? { login: a.login } : null, commit: { author: { name: a.name, email: a.email, date: day(9 - i * 3) }, message: messages[i] } })));
    if (url.includes("/languages")) return Response.json({ C: 100 });
    if (url.includes("/readme")) return new Response(`# Kite\nBuilt by ${ORLA.name} (@${ORLA.login}).`);
    return Response.json({ full_name: `${ORLA.login}/kite`, fork, parent: { full_name: "vexmoor-lab/kite" }, created_at: day(1), pushed_at: day(9) });
  };
  const sent: string[] = [];
  return {
    pid, sent, join,
    anonymous: (id = 2, on = true, fresh = false) => setAnonymous(get("SELECT * FROM users WHERE id=?", id)!, on, fresh),
    leave: () => run("UPDATE members SET status='left' WHERE project_id=? AND user_id=2", pid),
    rows: () => all("SELECT report FROM proof_checks ORDER BY id").map((r) => String(r.report)),
    check: (during?: () => void) => checkProof(pid, 1, {
      readRepo: (owner, name) => readRepo(owner, name, githubApi),
      readSite: async (url) => ({ url, ok: true, status: 200, note: "Answered", ...pageFacts(`<title>Kite by ${ORLA.name}</title><p>Kite, made by ${ORLA.name}</p>`) }),
      readVideo: async (url) => ({ url, ok: true, title: `Kite demo, ${ORLA.name}`, channel: ORLA.name }),
      ask: async (system, user) => {
        sent.push(user);
        during?.();
        return { text: JSON.stringify({ summary: `The README says ${ORLA.name} built it. Committer 1 also committed.`, claims: [], questions: [] }) };
      },
    }),
  };
}

/* The little of Next.js that actions and pages need outside a request, with someone signed in. */
async function signIn(userId: number) {
  const { createRequire } = await import("node:module");
  const { sessionToken } = await import("../lib/auth");
  const next = createRequire(__filename);
  next.extensions[".css"] = () => {};
  Object.assign(next("next/headers"), { cookies: async () => ({ get: (k: string) => (k === "sid" ? { value: sessionToken(userId) } : undefined), delete() {} }), headers: async () => new Headers() });
  Object.assign(next("next/cache"), { revalidatePath() {} });
}

/* The card as the team sees it, or with `judge`, as reviewers and admins do. */
async function card(projectId: number, judge = false) {
  const { createRequire } = await import("node:module");
  createRequire(__filename).extensions[".css"] = () => {};
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { ProofCheck } = await import("../app/(app)/projects/[id]/proof-check");
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: { refresh() {} } as never }, createElement(ProofCheck, { projectId, canRun: true, judge })));
}

test("someone anonymous is given away nowhere: not stored, not shown, not sent to Gemini", async () => {
  for (const [how, o] of [...WAYS, ["nothing to match", UNMATCHED] as const]) {
    const w = await kite(o);
    w.anonymous();
    assert.ok((await w.check()).id, how);
    assert.deepEqual({ stored: giveaways(w.rows().join()), shown: giveaways(await card(w.pid) + await card(w.pid, true)), sent: giveaways(w.sent.join()) }, { stored: [], shown: [], sent: [] }, how);
    assert.deepEqual(w.sent, [], "a README or a commit message can name anyone, so Gemini gets nothing");
  }
});

test("someone anonymous still counts for the team, however their commits are matched", async () => {
  for (const [how, o] of WAYS) {
    const w = await kite(o);
    w.anonymous();
    await w.check();
    const { checks } = JSON.parse(w.rows()[0]);
    assert.ok(checks.some((c: { status: string; text: string }) => c.status === "ok" && c.text.startsWith("The team made")), `${how}: ${JSON.stringify(checks)}`);
    assert.match(await card(w.pid, true), /The team made at least 60% of the commits/, `${how}: reviewers and admins see it`);
    assert.ok(!checks.some((c: { status: string; text: string }) => c.status === "bad" || /\b0 of its commits/.test(c.text)), `${how}: a fork is not called someone else's work`);
  }
});

test("a teammate cannot test guesses at who is anonymous by committing under names and running the check", async () => {
  const seen = async (o: Kite) => { const w = await kite(o); w.anonymous(); await w.check(); return { team: await card(w.pid), judge: await card(w.pid, true) }; };
  const miss = await seen(UNMATCHED);
  for (const [how, o] of WAYS) {
    const hit = await seen(o);
    assert.equal(hit.team, miss.team, `${how}: the team sees the same, right guess or wrong`);
    assert.notEqual(hit.judge, miss.judge, `${how}: reviewers and admins see whether it is the team's work`);
  }
});

test("on the project page only reviewers and admins learn whether a hidden name matched", async () => {
  const { run, now } = await import("../lib/db");
  const w = await kite();
  const college = Number(run("INSERT INTO colleges (slug, name, domains, status, created_at) VALUES ('kitefield','Kitefield','kitefield.example','active',?)", now()).lastInsertRowid);
  for (const [id, admin] of [[3, 0], [4, 1]])
    run("INSERT INTO users (id, sub, name, admin, verified, onboarded, created_at) VALUES (?,?,?,?,1,1,?)", id, `t:${id}`, `Viewer ${id}`, admin, now());
  run("UPDATE users SET college_id=?", college);
  run("UPDATE projects SET college_id=?, invited_at=? WHERE id=?", college, now(), w.pid);
  run("INSERT INTO review_invites (project_id, reviewer_id, created_at) VALUES (?,3,?)", w.pid, now());
  w.anonymous();
  await w.check();
  await signIn(1);
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { default: page } = await import("../app/(app)/projects/[id]/page");
  const Project = (page as { default?: typeof page }).default ?? page;
  for (const [viewer, learns, who] of [[1, false, "teammate"], [2, false, "the anonymous teammate"], [3, true, "reviewer"], [4, true, "admin"]] as const) {
    await signIn(viewer);
    const html = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: { refresh() {} } as never }, await Project({ params: Promise.resolve({ id: String(w.pid) }) })));
    const proofCard = html.match(/<section[^>]*id="proof-check"[\s\S]*?<\/section>/)?.[0] ?? "";
    assert.ok(proofCard, `${who} sees the card`);
    assert.equal(proofCard.includes("The team made at least 60%"), learns, who);
    assert.deepEqual(giveaways(proofCard), [], who);
  }
});

test("with someone anonymous, the report is the same whoever they are and however they were matched", async () => {
  const report = async (o: Kite) => { const w = await kite(o); w.anonymous(); await w.check(); return JSON.parse(w.rows()[0]); };
  const first = await report(WAYS[0][1]);
  for (const [how, o] of WAYS) assert.deepEqual(await report(o), first, how);
  // When the named teammates wrote most of it, not even whether the anonymous one was matched can be told.
  assert.deepEqual(await report({ ...WAYS[0][1], commits: [70, 20, 10] }), await report({ ...UNMATCHED, commits: [70, 20, 10] }));
});

test("a report written before someone went anonymous is not shown while they are, and the next one replaces it", async () => {
  const w = await kite();
  await w.check();
  assert.ok(giveaways(await card(w.pid)).length, "with everyone named, the report names them");
  w.anonymous();
  const html = await card(w.pid);
  assert.deepEqual(giveaways(html), []);
  assert.match(html, /last check is not shown/);
  w.anonymous(2, true, true);
  assert.deepEqual(giveaways(await card(w.pid)), [], "a new alias changes nothing");
  w.anonymous(2, false);
  assert.ok(giveaways(await card(w.pid)).length, "named again, so the report is back");
  w.anonymous();
  await w.check();
  assert.equal(w.rows().length, 1, "the reports that named them are gone");
  assert.deepEqual(giveaways(w.rows().join()), []);
  w.anonymous(1);
  const later = await card(w.pid);
  assert.match(later, /Automatic checks/, "that report names nobody, so it still shows when someone else goes anonymous");
  assert.ok(!/bteskal|Bram Teskal/.test(later));
});

test("a report saved before this rule is not shown while someone in it is anonymous", async () => {
  const { run, now } = await import("../lib/db");
  const w = await kite();
  const old = {
    v: 1, total: 60, sites: [], videos: [], unread: [], outsiders: [{ who: ORLA.name, commits: 60, share: 1 }],
    repos: [{ url: `https://github.com/${ORLA.login}/kite`, full: `${ORLA.login}/kite`, ok: true }],
    members: [{ slot: 1, userId: 2, role: "Builder", did: "", login: ORLA.login, commits: 0, share: 0, lastAt: null, matchedBy: null }],
    checks: [{ status: "bad", text: `Only 0% of the commits are by this team. Most are by ${ORLA.name} (100%).` }],
    ai: { summary: `${ORLA.login} wrote the code.`, claims: [], questions: [] },
  };
  run("INSERT INTO proof_checks (project_id, by_id, report, created_at) VALUES (?,1,?,?)", w.pid, JSON.stringify(old), now());
  assert.match(await card(w.pid), /Orla Vexmoor/, "an old report still reads as it did");
  w.anonymous();
  assert.deepEqual(giveaways(await card(w.pid)), []);
});

test("the rule reaches people who left, who joined after the report, and who deleted their account while anonymous", async () => {
  const left = await kite();
  left.anonymous();
  left.leave();
  await left.check();
  assert.deepEqual(giveaways(left.rows().join() + await card(left.pid) + left.sent.join()), [], "left the team");

  const late = await kite({ joined: false });
  await late.check();
  late.anonymous();
  late.join(2);
  assert.deepEqual(giveaways(await card(late.pid)), [], "joined after the report");

  const gone = await kite();
  gone.anonymous();
  await signIn(2);
  const { bridge } = await import("../lib/bridge");
  const { deleteAccount } = await import("../app/actions");
  assert.ok((await bridge(deleteAccount, { confirm: "delete" })).ok);
  await gone.check();
  assert.deepEqual(giveaways(gone.rows().join() + await card(gone.pid) + gone.sent.join()), [], "deleted while anonymous");
});

test("going anonymous while the check runs: nothing that names them is saved", async () => {
  const w = await kite();
  const r = await w.check(() => void w.anonymous());
  assert.match(r.error ?? "", /anonymous/);
  assert.deepEqual(w.rows(), []);
});

test("with everyone named, committers reach Gemini only by number, and the card still names them", async () => {
  const w = await kite(UNMATCHED);
  await w.check();
  const facts = JSON.parse(w.sent[0]);
  assert.deepEqual(facts.other_committers.map((o: { who: string }) => o.who), ["Committer 1", "Committer 2"]);
  assert.match(facts.automatic_checks.join(" "), /Committer 1 \(60%\) and Committer 2 \(10%\)/);
  assert.ok(!w.sent[0].includes("zz-stranger"));
  assert.ok(!w.rows()[0].includes('"login":"'), "nobody's GitHub login is kept as a member's");
  const html = await card(w.pid);
  assert.match(html, /ovx-zephyr \(60%\) and zz-stranger \(10%\)/);
  assert.ok(!html.includes("Committer 1"));
});

/* Orla deletes the account the way Orla would, with the real action. */
async function deleteOrla() {
  await signIn(2);
  const { bridge } = await import("../lib/bridge");
  const { deleteAccount } = await import("../app/actions");
  assert.ok((await bridge(deleteAccount, { confirm: "delete" })).ok);
}

test("someone who deleted their account is not brought back from GitHub: not stored, not shown, not sent", async () => {
  for (const [how, o] of [...WAYS, ["nothing to match", UNMATCHED] as const])
    for (const state of ["on the team", "left the team", "was anonymous for a while"]) {
      const w = await kite(o);
      if (state === "left the team") w.leave();
      if (state === "was anonymous for a while") { w.anonymous(); w.anonymous(2, false); }
      await deleteOrla();
      assert.ok((await w.check()).id, `${how}, ${state}`);
      assert.deepEqual({ stored: giveaways(w.rows().join()), shown: giveaways(await card(w.pid) + await card(w.pid, true)), sent: giveaways(w.sent.join()) }, { stored: [], shown: [], sent: [] }, `${how}, ${state}`);
      assert.deepEqual(w.sent, [], "a README can still name them, so Gemini gets nothing");
    }
});

test("with a deleted account on the team, the card gives the true reason and calls nobody's work fake", async () => {
  const w = await kite();
  await deleteOrla();
  await w.check();
  for (const html of [await card(w.pid), await card(w.pid, true)]) {
    assert.match(html, /has deleted their account/);
    assert.match(html, /commits by someone who deleted their account cannot be matched/i);
  }
  assert.ok(!JSON.parse(w.rows()[0]).checks.some((c: { status: string }) => c.status === "bad"));
});

test("deleting the account while the check runs: nothing is saved", async () => {
  const w = await kite();
  const { run } = await import("../lib/db");
  // What deleteAccount does, as far as the check can see, landing in the middle of the Gemini call.
  const r = await w.check(() => void run("UPDATE users SET name='Deleted user', email=NULL, github='', deleted=1 WHERE id=2"));
  assert.match(r.error ?? "", /deleted their account/);
  assert.deepEqual(w.rows(), []);
});

test("a report that already brought a deleted person back is hidden, and the next check deletes it", async () => {
  const { run } = await import("../lib/db");
  const w = await kite();
  await w.check();
  // As left by an older version: the account is deleted, and a report written afterwards names them.
  run("UPDATE users SET name='Deleted user', email=NULL, github='', deleted=1 WHERE id=2");
  const html = await card(w.pid, true);
  assert.deepEqual(giveaways(html), []);
  assert.match(html, /last check is not shown/);
  await w.check();
  assert.equal(w.rows().length, 1);
  assert.deepEqual(giveaways(w.rows().join()), []);
});

test("a deleted account that was never on the project leaves its check as it was", async () => {
  const w = await kite({ joined: false });
  await deleteOrla();
  await w.check();
  assert.equal(w.sent.length, 1, "Gemini still compares");
  assert.ok(!JSON.parse(w.rows()[0]).anonymous);
});
