"use server";

import { currentUser } from "@/lib/auth";
import { isMember } from "@/lib/college";
import { allow } from "@/lib/notify";
import { hubRows, mentionsOf, setMute, type HubRow, type Mention, type Mute } from "@/lib/hub";
import { teamAccess } from "@/lib/teamchat";
import { publish } from "@/lib/realtime";
export type { HubRow, Mention, Mute } from "@/lib/hub";

/* The Messages hub's list, refreshed when the tab's live stream says something changed. Only the signed-in member's
   own projects (current teams, own college) and own conversations. */
async function member() {
  const me = await currentUser();
  return me?.onboarded && isMember(me) ? me : null;
}
const NO = { error: "Sign in and verify your college email first." };

export async function hubData(): Promise<{ rows: HubRow[] } | { error: string }> {
  const me = await member();
  if (!me) return NO;
  if (!allow(`hub:${me.id}`, 120, 60)) return { error: "Slow down a little." };
  return { rows: hubRows(me) };
}

export async function hubMentions(): Promise<{ mentions: Mention[] } | { error: string }> {
  const me = await member();
  if (!me) return NO;
  if (!allow(`hub:${me.id}`, 120, 60)) return { error: "Slow down a little." };
  return { mentions: mentionsOf(me) };
}

/* How much a project's chat may alert this person: every message, only mentions, or nothing. */
export async function muteProject(projectId: number, mute: Mute): Promise<{ mute: Mute } | { error: string }> {
  const t = teamAccess(await currentUser(), projectId);
  if (!t) return { error: "Only the team can change this." };
  if (!allow(`mute:${t.me.id}`, 30, 60)) return { error: "Slow down a little." };
  const m = setMute(t.p.id, t.me.id, mute);
  publish([t.me.id]);
  return { mute: m };
}
