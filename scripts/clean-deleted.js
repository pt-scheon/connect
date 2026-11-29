/* Finishes deleting accounts that were deleted before lib/erase.js: the copies of what they typed, leftover details and
   files that deleting did not take then.

     node scripts/clean-deleted.js [database file]                       dry run: says what would change, changes nothing
     node scripts/clean-deleted.js [database file] --apply --backup DIR  copies what it changes to DIR, then changes it

   On the server DATABASE_PATH names the file. Deploy first, then run it from /app, keeping the backup on the volume
   (anything outside /data is lost at the next deploy). Run it before backfill-names.js: that turns some names into
   "Someone", and this then cannot tell a deleted person's copies from those of someone here who took theirs down.

     node scripts/clean-deleted.js
     node scripts/clean-deleted.js --apply --backup /data/connect-before-clean

   DIR gets the whole database and each file that is removed. It holds what people asked to have erased, so delete it
   once you are satisfied. Running this again changes nothing. It prints counts and row numbers, never names or words. */
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const { eraseAccount, eraseOrphans } = require("../lib/erase.js");

const hasAuthor = (db) => db.pragma("table_info(notifications)").some((c) => c.name === "author_id");

function cleanUp(db) {
  const accounts = db.prepare("SELECT id FROM users WHERE deleted=1").all().map((u) => u.id);
  const done = {}, files = [];
  const add = (more) => { for (const [what, n] of Object.entries(more)) done[what] = (done[what] ?? 0) + n; };
  for (const id of accounts) {
    const r = eraseAccount(db, id);
    add(r.done);
    files.push(...r.files);
  }
  const rest = eraseOrphans(db);
  add(rest.done);
  return { accounts: accounts.length, done, files: [...new Set(files)], kept: rest.kept };
}

function report(r, files, applied) {
  const total = Object.values(r.done).reduce((a, n) => a + n, 0), would = applied ? "" : "would be ";
  const out = [
    applied ? "Applied." : "Dry run: nothing was changed.",
    `${r.accounts} deleted accounts looked at.`,
    `${total} rows ${would}changed or removed, and ${files} files ${would}removed.`,
    ...Object.entries(r.done).sort().map(([what, n]) => `  ${String(n).padStart(5)}  ${what}`),
  ];
  if (r.kept.length)
    out.push(`Left alone, and needs a person to look: ${r.kept.length} notices quote something that is gone and name someone who is still here: `
      + r.kept.slice(0, 40).map((id) => `notifications#${id}`).join(" ") + (r.kept.length > 40 ? ` and ${r.kept.length - 40} more` : ""));
  return out.join("\n");
}

/* Where uploads are, as lib/files.ts has it, and only keys of the shape it makes. */
const stored = (file, keys) => keys.filter((key) => /^[A-Za-z0-9_-]{24}$/.test(key))
  .map((key) => ({ key, at: path.join(path.dirname(file), "uploads", key) })).filter((f) => fs.existsSync(f.at));

/* A dry run does the real work on a copy held in memory, so it counts exactly what applying would change. */
function dryRun(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 30000 });
  let bytes;
  try { bytes = db.serialize(); } finally { db.close(); }
  bytes[18] = bytes[19] = 1; // a database in memory cannot be in WAL mode
  const copy = new Database(bytes);
  try {
    if (!hasAuthor(copy)) copy.exec("ALTER TABLE notifications ADD COLUMN author_id INTEGER");
    const r = cleanUp(copy);
    console.log(report(r, stored(file, r.files).length, false));
  } finally { copy.close(); }
}

async function apply(file, dir) {
  const db = new Database(file, { fileMustExist: true, timeout: 30000 });
  try {
    if (!hasAuthor(db)) throw new Error("This database has not been opened by the fixed app yet. Deploy it first, then run this. Nothing was changed.");
    if (fs.existsSync(dir)) throw new Error("The backup folder is already there. Give a new name; a backup is never written over.");
    fs.mkdirSync(dir, { mode: 0o700 }); // it holds everyone's data, so it is private from the start
    const saved = path.join(dir, "connect.db");
    fs.writeFileSync(saved, "", { flag: "wx", mode: 0o600 });
    await db.backup(saved);
    const copy = new Database(saved);
    try {
      copy.pragma("journal_mode = DELETE"); // one file, with no -wal or -shm beside it to forget
      if (copy.pragma("quick_check", { simple: true }) !== "ok") throw new Error("The backup did not pass its check, so nothing was changed.");
    } finally { copy.close(); }

    db.pragma("secure_delete = ON"); // overwrites what it removes (what was deleted earlier can linger until a VACUUM)
    const { r, files } = db.transaction(() => {
      const r = cleanUp(db), files = stored(file, r.files);
      if (files.length) fs.mkdirSync(path.join(dir, "uploads"), { mode: 0o700 });
      // Every file is in the backup before the first one is removed.
      for (const f of files) fs.copyFileSync(f.at, path.join(dir, "uploads", f.key));
      for (const f of files) fs.rmSync(f.at, { force: true });
      return { r, files };
    }).immediate();
    db.pragma("wal_checkpoint(TRUNCATE)");
    console.log(report(r, files.length, true));
    console.log(`Backup: ${dir} (it holds what was erased: delete it once you are satisfied).`);
  } finally { db.close(); }
}

async function main(args) {
  let go = false, backup = "", file = "";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--apply") go = true;
    else if (args[i] === "--backup" && args[i + 1] && !args[i + 1].startsWith("-")) backup = args[++i];
    else if (!args[i].startsWith("-") && !file) file = args[i];
    else throw new Error(`Did not understand ${args[i]}. Nothing was changed.`);
  }
  if (go && !backup) throw new Error("--apply needs --backup DIR, a new folder to copy things to first. Nothing was changed.");
  file = path.resolve(file || process.env.DATABASE_PATH || "./data/connect.db");
  if (go) await apply(file, path.resolve(backup));
  else dryRun(file);
}

main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
