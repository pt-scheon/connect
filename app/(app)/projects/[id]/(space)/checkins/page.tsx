import { notFound } from "next/navigation";
import { get } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { teamOf, teamProject } from "@/lib/teamchat";
import { checkinsOf, pulseOf } from "@/lib/checkins";
import { TeamCheckins } from "@/app/(app)/projects/[id]/team-checkins";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const p = get("SELECT name FROM projects WHERE id=? AND college_id=?", Number((await params).id), me.college_id);
  return { title: p ? `${p.name} · Check-ins` : "Check-ins" };
}

/* The Check-ins tab: what each teammate did this week, what is next and what is in their way. Only the team sees it. */
export default async function CheckinsPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const id = Number((await params).id);
  if (!teamProject(id, me)) notFound();
  const team = teamOf(id).map((u) => ({ id: u.id as number, name: String(u.name), picture: u.picture ?? null, role: String(u.role || "Member"), lead: !!u.lead }));
  return <TeamCheckins project={id} me={me.id} team={team} initial={{ weeks: checkinsOf(id), pulse: pulseOf(id) }} />;
}
