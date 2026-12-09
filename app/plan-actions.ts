"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { isMember } from "@/lib/college";
import { allow } from "@/lib/notify";
import { rsvp } from "@/lib/plans";

/* "Going" to a club plan, or not any more. */
export async function rsvpPlan(planId: number, on: boolean): Promise<{ going: number; on: boolean } | { error: string }> {
  const me = await currentUser();
  if (!me?.onboarded || !isMember(me)) return { error: "Verify your college or work email first." };
  if (!allow(`rsvp:${me.id}`, 40, 60)) return { error: "Slow down a little." };
  const r = rsvp(me, Math.trunc(Number(planId)) || 0, !!on);
  if (!("error" in r)) revalidatePath("/clubs", "layout");
  return r;
}
