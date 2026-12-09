"use server";

import { currentUser } from "@/lib/auth";
import { allow } from "@/lib/notify";
import { teamAccess, systemLine } from "@/lib/teamchat";
import { publishTeam } from "@/lib/realtime";
import { CHECKED_IN, checkinsOf, pulseOf, saveCheckin, toldTeamThisWeek, type CheckinWeek, type Pulse } from "@/lib/checkins";

const NO = { error: "Only the team can use this." };
export type CheckinsView = { weeks: CheckinWeek[]; pulse: Pulse };

/* A project's check-ins: only its current team, at the same college. */
export async function loadCheckins(projectId: number): Promise<CheckinsView | { error: string }> {
  const t = teamAccess(await currentUser(), projectId);
  if (!t) return NO;
  return { weeks: checkinsOf(t.p.id), pulse: pulseOf(t.p.id) };
}

/* Writes this person's check-in for the week. The first one each week puts a line in the team chat, and only the first:
   clearing it and writing it again does not repeat the line. */
export async function saveMyCheckin(projectId: number, d: { done?: string; next?: string; stuck?: string }): Promise<CheckinsView | { error: string }> {
  const t = teamAccess(await currentUser(), projectId);
  if (!t) return NO;
  if (!allow(`checkin:${t.me.id}`, 20, 600)) return { error: "Slow down a little. Try again in a few minutes." };
  const r = saveCheckin(t.p.id, t.me.id, { done: d?.done, next: d?.next, stuck: d?.stuck });
  if ("error" in r) return r;
  if (r.first && !toldTeamThisWeek(t.p.id, t.me.id)) systemLine(t.p.id, CHECKED_IN, t.me.id);
  else publishTeam(t.p.id);
  return { weeks: checkinsOf(t.p.id), pulse: pulseOf(t.p.id) };
}
