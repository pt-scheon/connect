import { Suspense } from "react";
import { all } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { hubRows } from "@/lib/hub";
import { Hub } from "./hub";

/* The Messages hub: one list of every project the person is on and every direct conversation, beside whichever
   conversation is open (app/(app)/messages/hub.tsx). The list stays put while people move between conversations. */
export default async function MessagesLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMember();
  // People at the same college the person may write to, for search ("Start a chat").
  const people = all(
    `SELECT id, name, picture, branch FROM users WHERE college_id=? AND verified=1 AND suspended=0 AND deleted=0 AND onboarded=1 AND id<>?
       AND id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?) ORDER BY name`, me.college_id, me.id, me.id,
  ).map((u) => ({ id: u.id as number, name: String(u.name), picture: (u.picture ?? null) as string | null, branch: String(u.branch ?? "") }));
  return <Suspense><Hub initial={hubRows(me)} people={people}>{children}</Hub></Suspense>;
}
