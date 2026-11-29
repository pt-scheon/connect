import { notFound } from "next/navigation";
import { all, get } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { markTeamRead, maxRev, readUpTo, teamOf, teamPage, teamProject, teamReads } from "@/lib/teamchat";
import { callStatus, pins } from "@/lib/teamspace";
import { muteOf } from "@/lib/hub";
import { TeamChat } from "@/app/(app)/projects/[id]/team-chat";
import { ProjectHead } from "./project-head";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const p = teamProject(Number((await params).id), me);
  return { title: p ? `${p.name} · Messages` : "Messages" };
}

/* A project's team chat inside the Messages hub: the same chat as the team space (one chat, two ways in), with the
   team, the open tasks, any call that is on and how much it may alert this person. Only the current team. */
export default async function ProjectChat({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ m?: string }> }) {
  const me = await requireMember();
  const id = Number((await params).id);
  const p = teamProject(id, me);
  if (!p) notFound();
  const first = teamPage(id, me.id, { limit: 100 });
  const readBefore = readUpTo(id, me.id);
  markTeamRead(id, me.id);
  const blocked = all("SELECT blocked_id FROM blocks WHERE user_id=?", me.id).map((r) => r.blocked_id as number);
  const team = teamOf(id).map((u) => ({ id: u.id as number, name: String(u.name), picture: u.picture ?? null, role: String(u.role || "Member"), lead: !!u.lead }));
  const open = (get("SELECT COUNT(*) n FROM team_tasks WHERE project_id=? AND status<>'done' AND deleted_at IS NULL", id)?.n ?? 0) as number;
  const call = callStatus(id);
  const focus = Math.trunc(Number((await searchParams).m)) || 0;
  return (
    <div className="chat-wrap hub-conv">
      <ProjectHead project={{ id, name: String(p.name) }} team={team} openTasks={open} call={!!call} mute={muteOf(id, me.id)} />
      <TeamChat key={id} project={id} me={me.id} lead={p.lead_id === me.id} team={team} initial={first.messages} initialOlder={first.older} initialPins={pins(id)}
        initialRev={maxRev(id)} initialReads={teamReads(id)} readBefore={readBefore} blocked={blocked} roster={false} focus={focus} anon={!!me.anon} />
    </div>
  );
}
