import Link from "next/link";
import { get } from "@/lib/db";
import { shownName } from "@/lib/actors";
import { namesFor, renderTokens, tokenIds } from "@/lib/mentions";
import * as A from "@/app/actions";
import { F } from "@/app/ui";
import "./report.css";

/* A reported team chat message, for the college's admins: only that message as it was when reported (who sent it,
   when, its words and file), which project's chat it is from, and whether it is still there. Nothing else from the
   chat is shown or reachable from here. */
export function ReportedMessage({ r }: { r: { id: number; target_id: number; snapshot: string | null; reason: string; reason_kind: string; by_name: string } }) {
  let snap: { project: number; author: number; at: number; text: string; edited?: boolean; kind: string; file: { key: string; name: string; type: string } | null } | null = null;
  try { snap = r.snapshot ? JSON.parse(r.snapshot) : null; } catch { snap = null; }
  const project = snap ? get("SELECT id, name FROM projects WHERE id=?", snap.project) : null;
  const author = snap ? get("SELECT id, name, deleted FROM users WHERE id=?", snap.author) : null;
  const now = get("SELECT deleted_at, deleted_kind FROM team_messages WHERE id=?", r.target_id);
  const names = snap ? namesFor(tokenIds(snap.text)) : new Map<number, string>();
  const words = snap ? renderTokens(snap.text, (id) => names.get(id)) : "";
  const state = !now ? "The sender's account has been deleted, and the message with it."
    : now.deleted_at ? (now.deleted_kind === "admin" ? "Already removed by an admin." : now.deleted_kind === "lead" ? "Removed by the project lead since." : "The sender has deleted it since.")
    : "Still in the chat.";
  return (
    <div className="stack tight report-msg">
      <span>A team chat message{project ? <> in <Link href={`/projects/${project.id}`}>{project.name}</Link></> : ""} <span className="small muted">reported by {r.by_name}{r.reason_kind ? ` as ${r.reason_kind}` : ""}</span></span>
      <span className="small">{r.reason}</span>
      {snap ? (
        <blockquote className="report-quote">
          <span className="small muted">
            {author ? <Link href={`/u/${author.id}`}>{shownName(author.name, author.deleted)}</Link> : "Someone"}, {new Date(snap.at * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}{snap.edited ? " (edited)" : ""}
          </span>
          {words && <span style={{ whiteSpace: "pre-wrap" }}>{words}</span>}
          {snap.file && <a href={`/api/files/${snap.file.key}`} target="_blank" rel="noopener noreferrer">{snap.file.name}</a>}
        </blockquote>
      ) : <span className="small muted">The words of this message were deleted with the sender&apos;s account.</span>}
      <span className="small muted">{state} You see this one message only, as it was when reported. Upholding does not change anyone&apos;s credit.</span>
      <div className="row">
        {now && !now.deleted_at && <F action={A.closeReport} back="/admin" hidden={{ report: r.id, result: "upheld", revoke: "remove" }} confirm="Remove this message from the team chat?"><button className="btn danger sm">Uphold and remove the message</button></F>}
        {author && !author.deleted && <F action={A.setSuspended} back="/admin" hidden={{ user: author.id, on: 1 }} confirm="Suspend the sender?"><button className="btn ghost sm">Suspend the sender</button></F>}
        <F action={A.closeReport} back="/admin" hidden={{ report: r.id, result: "upheld" }}><button className="btn ghost sm">Uphold</button></F>
        <F action={A.closeReport} back="/admin" hidden={{ report: r.id, result: "dismissed" }}><button className="btn ghost sm">Dismiss</button></F>
      </div>
    </div>
  );
}
