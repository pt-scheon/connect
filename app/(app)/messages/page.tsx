import { all } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { NewChat } from "./chat";
import { pushPublicKey } from "@/lib/push";
import { PushToggle } from "@/app/push-toggle";

export const metadata = { title: "Messages" };

/* The hub with no conversation open: on wide screens, a place to start one. On phones only the list shows. */
export default async function Messages({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const me = await requireMember();
  const fresh = !!(await searchParams).new;
  const people = all(
    `SELECT id, name, picture, branch, skills FROM users WHERE college_id=? AND verified=1 AND suspended=0 AND deleted=0 AND onboarded=1 AND id<>?
       AND id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?) ORDER BY name`, me.college_id, me.id, me.id);
  return (
    <section className="chat chat-idle">
      <div className="stack" style={{ maxWidth: 460, width: "100%" }}>
        {fresh && <a href="/messages" className="chat-back hub-back-text">← All conversations</a>}
        <h2>{fresh ? "New message" : "Your projects and people, in one place"}</h2>
        <p className="small muted">Each project&rsquo;s chat is for its current team only. Direct messages stay inside your college. You can block anyone from their chat.</p>
        <PushToggle publicKey={pushPublicKey()} compact />
        <NewChat people={people} />
      </div>
    </section>
  );
}
