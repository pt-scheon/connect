import { notFound } from "next/navigation";
import { all, get } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { markTeamRead, maxRev, readUpTo, teamOf, teamPage, teamProject, teamReads } from "@/lib/teamchat";
import { pins } from "@/lib/teamspace";
import { TeamChat } from "@/app/(app)/projects/[id]/team-chat";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const p = get("SELECT name FROM projects WHERE id=? AND college_id=?", Number((await params).id), me.college_id);
  return { title: p ? `${p.name} · Team chat` : "Team chat" };
}

/* The team chat tab. Pages render alongside their layout, so this checks the team itself rather than trusting it. */
export default async function TeamChatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ m?: string }> }) {
  const me = await requireMember();
  const id = Number((await params).id);
  const p = teamProject(id, me);
  if (!p) notFound();
  const first = teamPage(id, me.id, { limit: 100 });
  const readBefore = readUpTo(id, me.id);
  markTeamRead(id, me.id);
  const team = teamOf(id).map((u) => ({ id: u.id as number, name: String(u.name), picture: u.picture ?? null, role: String(u.role || "Member"), lead: !!u.lead }));
  const blocked = all("SELECT blocked_id FROM blocks WHERE user_id=?", me.id).map((r) => r.blocked_id as number);
  return <TeamChat project={id} me={me.id} lead={p.lead_id === me.id} team={team} initial={first.messages} initialOlder={first.older} initialPins={pins(id)}
    initialRev={maxRev(id)} initialReads={teamReads(id)} readBefore={readBefore} blocked={blocked} anon={!!me.anon}
    focus={Math.trunc(Number((await searchParams).m)) || 0} />;
}
