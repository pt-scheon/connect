import { currentUser, baseUrl } from "@/lib/auth";
import { get, now } from "@/lib/db";
import { push } from "@/lib/push";
import { isMember } from "@/lib/college";
import { allow } from "@/lib/notify";
import { LIMITS, cleanName, maxFor, remove, save, sizeText, sniff } from "@/lib/files";
import { markTeamRead, plainText, postMessage, teamAccess, teamMessage, teamRecipients } from "@/lib/teamchat";
import { publishTeam } from "@/lib/realtime";
import { alertable } from "@/lib/hub";

export const dynamic = "force-dynamic";

const no = (error: string, status = 400) => Response.json({ error }, { status });
const LABEL = { image: "a photo", video: "a video", voice: "a voice note", file: "a file" } as const;

/* Sends one attachment (and an optional caption) to a project's team chat. Multipart form: project, file, caption,
   w, h, voice, seconds, reply, cid. The same checks as attachments in direct messages (app/api/messages/attach):
   our own pages only, the file accepted by what its bytes are, size, hourly and daily limits. */
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || (new URL(origin).host !== host && origin !== new URL(baseUrl()).origin)) return no("Bad origin.", 403);
  if (Number(req.headers.get("content-length") || 0) > LIMITS.videoBytes + 64 * 1024) return no(`That is over ${sizeText(LIMITS.videoBytes)}.`, 413);

  const me = await currentUser();
  if (!me?.onboarded || !isMember(me)) return no("Sign in first.", 401);
  let fd: FormData;
  try { fd = await req.formData(); } catch { return no("Could not read the upload."); }
  const p = teamAccess(me, fd.get("project"))?.p;
  if (!p) return no("Only the team can send files here.", 403);
  // A retry of an upload that already arrived (the answer was lost): hand back that message, nothing saved twice.
  const cid = String(fd.get("cid") ?? "");
  const had = /^[A-Za-z0-9_-]{8,40}$/.test(cid) ? get("SELECT id FROM team_messages WHERE project_id=? AND user_id=? AND client_id=?", p.id, me.id, cid) : null;
  if (had) return Response.json({ message: teamMessage(p.id, me.id, had.id) });
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return no("Pick a file.");
  if (file.size > LIMITS.videoBytes) return no(`That is over ${sizeText(LIMITS.videoBytes)}.`, 413);
  if (!allow(`up:${me.id}`, LIMITS.perHour, 3600)) return no(`You can send ${LIMITS.perHour} files an hour. Try again later.`, 429);
  // Files sent in the last day, in team chats and direct messages together (a deleted file still counts).
  const today = get("SELECT COALESCE(SUM(file_size),0) n FROM team_messages WHERE user_id=? AND file_size IS NOT NULL AND created_at>?", me.id, now() - 86400).n
    + get("SELECT COALESCE(SUM(file_size),0) n FROM messages WHERE from_id=? AND file_key IS NOT NULL AND created_at>?", me.id, now() - 86400).n;
  if (today + file.size > LIMITS.bytesPerDay) return no(`You have sent ${sizeText(today)} of files today. The limit is ${sizeText(LIMITS.bytesPerDay)} a day.`, 429);

  const bytes = Buffer.from(await file.arrayBuffer());
  const t = sniff(bytes, file.name, fd.get("voice") === "1");
  if (!t) return no("Send a photo, a video (MP4, MOV, WebM), a PDF, a Word, PowerPoint or Excel file, or a text file.", 415);
  if (bytes.length > maxFor(t.kind)) return no(`${t.kind === "image" ? "Photos" : t.kind === "video" ? "Videos" : t.kind === "voice" ? "Voice notes" : "Files"} can be up to ${sizeText(maxFor(t.kind))}.`, 413);
  const dim = (k: string) => { const v = Math.round(Number(fd.get(k))); return v > 0 && v <= 20000 ? v : null; };
  const secs = Math.round(Number(fd.get("seconds")) || 0);
  const visual = t.kind === "image" || t.kind === "video";
  const key = save(bytes);
  const r = postMessage(p.id, me.id, {
    text: String(fd.get("caption") ?? ""), replyTo: fd.get("reply"), cid: fd.get("cid"),
    file: { kind: t.kind, key, name: cleanName(file.name, t.ext), type: t.mime, size: bytes.length, w: visual ? dim("w") : null, h: visual ? dim("h") : null, secs: t.kind === "voice" && secs > 0 && secs < 3600 ? secs : null },
  });
  if (r.existed) { remove(key); return Response.json({ message: teamMessage(p.id, me.id, r.id) }); }
  markTeamRead(p.id, me.id, r.id);
  publishTeam(p.id);
  const caption = plainText(String(get("SELECT text FROM team_messages WHERE id=?", r.id)?.text ?? ""));
  for (const to of alertable(p.id, teamRecipients(p.id, me.id), r.mentioned, me.id))
    void push(to, { type: "team", project: p.id, title: String(get("SELECT name FROM projects WHERE id=?", p.id)?.name ?? "Team chat"), text: `${me.name} sent ${LABEL[t.kind]}${caption ? `: ${caption.slice(0, 100)}` : ""}`, url: `/messages/p/${p.id}?m=${r.id}` });
  return Response.json({ message: teamMessage(p.id, me.id, r.id) });
}
