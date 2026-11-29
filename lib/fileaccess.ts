import { get, type Row } from "./db";

/* Who may open an uploaded file, asked again on every request (app/api/files/[key]):
   - proof on evidence: its owner, the teammate asked to confirm it, and admins of that college;
   - team chat files: the project's current team only, so leaving or being removed ends access at once;
   - direct message files: the two people in that conversation;
   - a file in a reported team chat message: also that college's admins, for that file only (lib/teamchat.ts
     reportSnapshot). They never get the rest of the chat.
   Returns the row that holds the file (for its name and type), or null. */
function reportedFile(key: string, collegeId: number): Row | null {
  const r = get("SELECT snapshot FROM reports WHERE kind='team_message' AND file_key=? AND college_id=? AND snapshot IS NOT NULL ORDER BY id DESC LIMIT 1", key, collegeId);
  if (!r) return null;
  try { const f = JSON.parse(r.snapshot).file; return f?.key === key ? { file_name: f.name, file_type: f.type } : null; } catch { return null; }
}
export function fileFor(key: string, me: Row | null | undefined): Row | null {
  if (!me) return null;
  return get("SELECT file_name, file_type, 'file' kind FROM evidence WHERE file_key=? AND (user_id=? OR teammate_id=? OR (college_id=? AND ?=1))", key, me.id, me.id, me.college_id, me.admin ? 1 : 0)
    ?? get(`SELECT t.* FROM team_messages t JOIN projects p ON p.id=t.project_id AND p.college_id=?
            JOIN members m ON m.project_id=t.project_id AND m.user_id=? AND m.status='active' WHERE t.file_key=?`, me.college_id, me.id, key)
    ?? get("SELECT * FROM messages WHERE file_key=? AND (from_id=? OR to_id=?)", key, me.id, me.id)
    ?? (me.admin ? reportedFile(key, me.college_id) : null)
    ?? null;
}
