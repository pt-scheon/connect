"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { currentUser, requireMember } from "@/lib/auth";
import { isMember } from "@/lib/college";
import { allow } from "@/lib/notify";
import { postIdea, removeIdea, voteIdea } from "@/lib/ideas";

const say = (key: "ok" | "err", msg: string, hash = ""): never => redirect(`/ideas?${key}=${encodeURIComponent(msg)}${hash}`);

/* Posts an idea to the person's college board. */
export async function postIdeaForm(fd: FormData) {
  const me = await requireMember();
  if (!allow(`idea:${me.id}`, 10, 600)) say("err", "Slow down a little. Try again in a few minutes.");
  const r = postIdea(me, fd.get("title"), fd.get("about"), fd.get("skills"));
  if ("error" in r) say("err", r.error, "#post");
  revalidatePath("/ideas");
  say("ok", "Posted. People at your college can add their vote now.", `#idea-${(r as { id: number }).id}`);
}

/* "I want this" from the board, without leaving the page. */
export async function voteIdeaAction(id: number, on: boolean): Promise<{ votes: number; voted: boolean } | { error: string }> {
  const me = await currentUser();
  if (!me?.onboarded || !isMember(me)) return { error: "Verify your college or work email first." };
  if (!allow(`idea-vote:${me.id}`, 60, 60)) return { error: "Slow down a little." };
  const r = voteIdea(me, Math.trunc(Number(id)) || 0, !!on);
  if (!("error" in r)) revalidatePath("/ideas");
  return r;
}

/* The person who posted it deletes it, or an admin takes it off the board. */
export async function removeIdeaForm(fd: FormData) {
  const me = await requireMember();
  const err = removeIdea(me, Math.trunc(Number(fd.get("id"))) || 0);
  if (err) say("err", err);
  revalidatePath("/ideas");
  say("ok", "Removed from the board.");
}
