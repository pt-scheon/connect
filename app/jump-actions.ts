"use server";

import { currentUser } from "@/lib/auth";
import { allow } from "@/lib/notify";
import { jump, type JumpHit } from "@/lib/jump";

/* The command palette's results for what was typed. */
export async function jumpSearch(q: string): Promise<JumpHit[]> {
  const me = await currentUser();
  if (me && !allow(`jump:${me.id}`, 120, 60)) return [];
  return jump(me, typeof q === "string" ? q : "");
}
