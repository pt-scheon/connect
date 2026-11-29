-- The database schema as handed over on 23 November 2026, before the project messages and tasks work.
-- scripts/migration.test.ts builds an invented database from it and checks that today's lib/db.ts upgrades it without losing anything.
CREATE TABLE activity (day INTEGER NOT NULL, user_id INTEGER NOT NULL, hits INTEGER DEFAULT 1, PRIMARY KEY (day, user_id));
CREATE TABLE allocations (project_id INTEGER, from_id INTEGER, to_id INTEGER, pct INTEGER, PRIMARY KEY (project_id, from_id, to_id));
CREATE TABLE applications (id INTEGER PRIMARY KEY, call_id INTEGER, project_id INTEGER, status TEXT DEFAULT 'pending', UNIQUE (call_id, project_id));
CREATE TABLE audits (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, admin_id INTEGER NOT NULL, verdict INTEGER NOT NULL, old_pot INTEGER, note TEXT, created_at INTEGER NOT NULL);
CREATE TABLE blocks (user_id INTEGER, blocked_id INTEGER, PRIMARY KEY (user_id, blocked_id));
CREATE TABLE call_signals (
  id INTEGER PRIMARY KEY, call_id INTEGER NOT NULL, to_id INTEGER NOT NULL, to_device TEXT, type TEXT NOT NULL, payload TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE calls (id INTEGER PRIMARY KEY, alum_id INTEGER, title TEXT, about TEXT, amount INTEGER, min_credit INTEGER, open INTEGER DEFAULT 1, college_id INTEGER);
CREATE TABLE claims (id INTEGER PRIMARY KEY, user_id INTEGER, text TEXT);
CREATE TABLE club_members (club_id INTEGER, user_id INTEGER, role TEXT DEFAULT 'Member', confirmed INTEGER DEFAULT 0, manage INTEGER DEFAULT 0, invited_by INTEGER, PRIMARY KEY (club_id, user_id));
CREATE TABLE club_plans (id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL, title TEXT NOT NULL, about TEXT DEFAULT '', day INTEGER NOT NULL, place TEXT DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE clubs (id INTEGER PRIMARY KEY, name TEXT, about TEXT, lead_id INTEGER, college_id INTEGER, status TEXT DEFAULT 'active', created_by INTEGER, created_at INTEGER, decided_by INTEGER, decided_at INTEGER, decline_reason TEXT DEFAULT '');
CREATE TABLE codes (user_id INTEGER PRIMARY KEY, email TEXT, code TEXT, expires INTEGER, tries INTEGER DEFAULT 0, college_name TEXT DEFAULT '');
CREATE TABLE colleges (
  id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, domains TEXT NOT NULL,
  status TEXT DEFAULT 'active', requested_by INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE comments (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, user_id INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER);
CREATE TABLE commission_apps (id INTEGER PRIMARY KEY, commission_id INTEGER NOT NULL, user_id INTEGER NOT NULL, note TEXT DEFAULT '', status TEXT DEFAULT 'pending', created_at INTEGER, UNIQUE (commission_id, user_id));
CREATE TABLE commission_milestones (id INTEGER PRIMARY KEY, commission_id INTEGER NOT NULL, title TEXT, done INTEGER DEFAULT 0);
CREATE TABLE commission_skills (commission_id INTEGER, skill TEXT, importance INTEGER DEFAULT 2, PRIMARY KEY (commission_id, skill));
CREATE TABLE commissions (
  id INTEGER PRIMARY KEY, college_id INTEGER NOT NULL, client_id INTEGER NOT NULL, club_id INTEGER, title TEXT NOT NULL, brief TEXT NOT NULL,
  deadline INTEGER, reward INTEGER NOT NULL, minted INTEGER DEFAULT 0, money INTEGER DEFAULT 0, money_note TEXT DEFAULT '', money_paid INTEGER DEFAULT 0,
  status TEXT DEFAULT 'open', doer_id INTEGER, proof_url TEXT DEFAULT '', rating INTEGER, rating_note TEXT DEFAULT '',
  reviewer_id INTEGER, review_ok INTEGER, dispute_by INTEGER, dispute_reason TEXT DEFAULT '', resolution TEXT DEFAULT '', paid_credit INTEGER,
  hidden INTEGER DEFAULT 0, created_at INTEGER NOT NULL, assigned_at INTEGER, delivered_at INTEGER, closed_at INTEGER
, on_time INTEGER, matched_brief INTEGER, hire_again INTEGER, fault TEXT DEFAULT '');
CREATE TABLE evidence (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, college_id INTEGER, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT DEFAULT '',
  file_key TEXT, file_name TEXT, file_type TEXT, skills TEXT DEFAULT '', value TEXT DEFAULT '', status TEXT DEFAULT 'pending',
  method TEXT DEFAULT '', teammate_id INTEGER, work_email TEXT, code TEXT, code_expires INTEGER, tries INTEGER DEFAULT 0,
  decided_by INTEGER, note TEXT DEFAULT '', created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, college_id INTEGER, kind TEXT DEFAULT 'idea', text TEXT NOT NULL, page TEXT DEFAULT '',
  status TEXT DEFAULT 'new', reply TEXT DEFAULT '', replied_by INTEGER, created_at INTEGER NOT NULL, replied_at INTEGER
);
CREATE TABLE follows (project_id INTEGER NOT NULL, user_id INTEGER NOT NULL, created_at INTEGER, PRIMARY KEY (project_id, user_id));
CREATE TABLE gifts (id INTEGER PRIMARY KEY, college_id INTEGER, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, amount INTEGER NOT NULL, note TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE gone_votes (project_id INTEGER, voter_id INTEGER, target_id INTEGER, PRIMARY KEY (project_id, voter_id, target_id));
CREATE TABLE grant_parts (id INTEGER PRIMARY KEY, grant_id INTEGER, title TEXT, amount INTEGER, paid INTEGER DEFAULT 0);
CREATE TABLE grants (id INTEGER PRIMARY KEY, project_id INTEGER, alum_id INTEGER, amount INTEGER);
CREATE TABLE identities (sub TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
CREATE TABLE live_checks (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, url TEXT, ok INTEGER, status INTEGER, note TEXT, created_at INTEGER NOT NULL);
CREATE TABLE login_codes (user_id INTEGER PRIMARY KEY, code_hash TEXT NOT NULL, expires INTEGER NOT NULL, tries INTEGER DEFAULT 0);
CREATE TABLE member_skills (project_id INTEGER, user_id INTEGER, skill TEXT, by_id INTEGER, PRIMARY KEY (project_id, user_id, skill, by_id));
CREATE TABLE members (
  project_id INTEGER, user_id INTEGER, role TEXT DEFAULT '', did TEXT DEFAULT '',
  status TEXT DEFAULT 'active', stake INTEGER DEFAULT 0, left_at INTEGER, PRIMARY KEY (project_id, user_id)
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, text TEXT NOT NULL,
  kind TEXT DEFAULT 'text', project_id INTEGER, seen INTEGER DEFAULT 0, created_at INTEGER NOT NULL
, file_key TEXT, file_name TEXT, file_type TEXT, file_size INTEGER, file_w INTEGER, file_h INTEGER, file_secs INTEGER);
CREATE TABLE milestones (id INTEGER PRIMARY KEY, project_id INTEGER, title TEXT, done INTEGER DEFAULT 0);
CREATE TABLE notifications (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, text TEXT, href TEXT, seen INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE project_seen (user_id INTEGER NOT NULL, project_id INTEGER NOT NULL, views INTEGER DEFAULT 0, last_at INTEGER NOT NULL, hidden INTEGER DEFAULT 0, PRIMARY KEY (user_id, project_id));
CREATE TABLE project_skills (project_id INTEGER, skill TEXT, PRIMARY KEY (project_id, skill));
CREATE TABLE projects (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, pitch TEXT NOT NULL, status TEXT DEFAULT 'recruiting',
  lead_id INTEGER NOT NULL, pot INTEGER DEFAULT 0, created_at INTEGER NOT NULL, shipped_at INTEGER
, hidden INTEGER DEFAULT 0, college_id INTEGER, live_url TEXT DEFAULT '', image_mime TEXT, image TEXT, image_key TEXT, invited_at INTEGER);
CREATE TABLE proof_checks (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, by_id INTEGER, report TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE proofs (id INTEGER PRIMARY KEY, project_id INTEGER, label TEXT, url TEXT);
CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE reports (id INTEGER PRIMARY KEY, by_id INTEGER, kind TEXT, target_id INTEGER, reason TEXT, open INTEGER DEFAULT 1, created_at INTEGER, college_id INTEGER, result TEXT DEFAULT '', reason_kind TEXT DEFAULT '');
CREATE TABLE requests (id INTEGER PRIMARY KEY, role_id INTEGER, project_id INTEGER, user_id INTEGER, status TEXT DEFAULT 'pending', note TEXT DEFAULT '', UNIQUE (project_id, user_id));
CREATE TABLE review_invites (project_id INTEGER, reviewer_id INTEGER, created_at INTEGER, PRIMARY KEY (project_id, reviewer_id));
CREATE TABLE review_log (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, reviewer_id INTEGER NOT NULL, verdict INTEGER, outcome INTEGER, created_at INTEGER NOT NULL, decider INTEGER);
CREATE TABLE reviews (project_id INTEGER, reviewer_id INTEGER, verdict INTEGER, note TEXT DEFAULT '', PRIMARY KEY (project_id, reviewer_id));
CREATE TABLE revoked (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, target_id INTEGER NOT NULL, report_id INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE role_skills (role_id INTEGER, skill TEXT, importance INTEGER DEFAULT 2, PRIMARY KEY (role_id, skill));
CREATE TABLE roles (id INTEGER PRIMARY KEY, project_id INTEGER, title TEXT, note TEXT DEFAULT '', open INTEGER DEFAULT 1);
CREATE TABLE shares (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, files TEXT NOT NULL, text TEXT, created_at INTEGER NOT NULL);
CREATE TABLE team_call_people (call_id INTEGER NOT NULL, user_id INTEGER NOT NULL, device TEXT NOT NULL, joined_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, left_at INTEGER, PRIMARY KEY (call_id, user_id, device));
CREATE TABLE team_calls (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, started_by INTEGER, video INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, ended_at INTEGER);
CREATE TABLE team_messages (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, user_id INTEGER, text TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'text',
  file_key TEXT, file_name TEXT, file_type TEXT, file_size INTEGER, file_w INTEGER, file_h INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE team_notes (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '', blocks TEXT NOT NULL DEFAULT '[]',
  important INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_by INTEGER, updated_by INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE TABLE team_pins (project_id INTEGER NOT NULL, message_id INTEGER NOT NULL, by_id INTEGER, created_at INTEGER NOT NULL, PRIMARY KEY (project_id, message_id));
CREATE TABLE team_reads (project_id INTEGER NOT NULL, user_id INTEGER NOT NULL, last_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (project_id, user_id));
CREATE TABLE team_signals (
  id INTEGER PRIMARY KEY, call_id INTEGER NOT NULL, to_id INTEGER NOT NULL, to_device TEXT NOT NULL, from_id INTEGER NOT NULL, from_device TEXT NOT NULL,
  type TEXT NOT NULL, payload TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE team_tasks (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', assignee_id INTEGER, due INTEGER,
  position REAL NOT NULL DEFAULT 0, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, done_at INTEGER
);
CREATE TABLE trusted_devices (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, label TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE updates (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, user_id INTEGER, kind TEXT DEFAULT 'post', text TEXT, created_at INTEGER);
CREATE TABLE users (
  id INTEGER PRIMARY KEY, sub TEXT UNIQUE NOT NULL, name TEXT NOT NULL, email TEXT, picture TEXT,
  branch TEXT DEFAULT '', grad_year INTEGER, role TEXT DEFAULT 'student', about TEXT DEFAULT '',
  college_email TEXT, verified INTEGER DEFAULT 0, admin INTEGER DEFAULT 0, skills TEXT DEFAULT '',
  resume TEXT, onboarded INTEGER DEFAULT 0, created_at INTEGER NOT NULL
, suspended INTEGER DEFAULT 0, email_verified INTEGER DEFAULT 0, github TEXT DEFAULT '', linkedin TEXT DEFAULT '', website TEXT DEFAULT '', email_notes INTEGER DEFAULT 1, open_to_join INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0, college_id INTEGER, super INTEGER DEFAULT 0, follow_notes INTEGER DEFAULT 1, calls_on INTEGER DEFAULT 1, dm_from TEXT DEFAULT 'all', session_v INTEGER DEFAULT 0, last_login_at INTEGER, last_login_ua TEXT DEFAULT '', two_step INTEGER DEFAULT 1, inbox_prev INTEGER DEFAULT 0, inbox_read_at INTEGER DEFAULT 0, stats_on INTEGER DEFAULT 1, terms_at INTEGER, anon INTEGER DEFAULT 0, alias TEXT, real_name TEXT, real_picture TEXT, anon_since INTEGER, photo_key TEXT, photo_mime TEXT);
CREATE TABLE voice_calls (
  id INTEGER PRIMARY KEY, caller_id INTEGER NOT NULL, callee_id INTEGER NOT NULL, video INTEGER DEFAULT 0,
  status TEXT DEFAULT 'ringing', caller_device TEXT, callee_device TEXT,
  created_at INTEGER NOT NULL, answered_at INTEGER, ended_at INTEGER, ended_by INTEGER
);
CREATE TABLE vouches (from_id INTEGER, to_id INTEGER, created_at INTEGER, PRIMARY KEY (from_id, to_id));
CREATE INDEX call_signals_to ON call_signals (to_id, id);
CREATE INDEX clubs_college ON clubs (college_id);
CREATE INDEX comments_project ON comments (project_id);
CREATE INDEX commissions_college ON commissions (college_id, status);
CREATE INDEX evidence_user ON evidence (user_id);
CREATE INDEX feedback_user ON feedback (user_id);
CREATE INDEX messages_inbox ON messages (to_id, seen);
CREATE INDEX messages_pair ON messages (from_id, to_id, id);
CREATE INDEX notifications_user ON notifications (user_id, seen);
CREATE INDEX projects_college ON projects (college_id);
CREATE INDEX proof_checks_project ON proof_checks (project_id, id);
CREATE INDEX push_subs_user ON push_subs (user_id);
CREATE INDEX team_calls_project ON team_calls (project_id, ended_at);
CREATE INDEX team_messages_project ON team_messages (project_id, id);
CREATE INDEX team_notes_project ON team_notes (project_id, updated_at);
CREATE INDEX team_signals_to ON team_signals (to_id, to_device, id);
CREATE INDEX team_tasks_project ON team_tasks (project_id, status, position);
CREATE INDEX trusted_devices_user ON trusted_devices (user_id);
CREATE INDEX updates_project ON updates (project_id);
CREATE INDEX users_college ON users (college_id);
CREATE INDEX voice_calls_people ON voice_calls (callee_id, status);
CREATE TRIGGER users_fake_new AFTER INSERT ON users WHEN (NEW.sub LIKE 'demo:%' OR NEW.sub LIKE 'seed:%') AND NEW.deleted=0 AND NEW.name NOT LIKE '% (fake)' BEGIN UPDATE users SET name=name||' (fake)' WHERE id=NEW.id; END;
CREATE TRIGGER users_fake_renamed AFTER UPDATE OF name ON users WHEN (NEW.sub LIKE 'demo:%' OR NEW.sub LIKE 'seed:%') AND NEW.deleted=0 AND NEW.name NOT LIKE '% (fake)' BEGIN UPDATE users SET name=name||' (fake)' WHERE id=NEW.id; END;
