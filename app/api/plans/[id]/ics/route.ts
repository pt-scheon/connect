import { baseUrl, currentUser } from "@/lib/auth";
import { isMember } from "@/lib/college";
import { planForIcs, planIcs } from "@/lib/plans";

const plain = (text: string, status: number) =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

/* GET /api/plans/<id>/ics  A club plan as a calendar file, for members of the college whose club it is. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await currentUser();
  if (!me?.onboarded || !isMember(me)) return plain("Sign in to Connect to add club plans to your calendar.", 401);
  const id = /^\d{1,9}$/.test((await params).id) ? Number((await params).id) : 0;
  const plan = id ? planForIcs(me, id) : undefined;
  if (!plan) return plain("That plan is not there any more.", 404);
  const base = baseUrl().replace(/\/+$/, "");
  // A file name from the plan's title: letters and numbers only, and a plain one for older browsers.
  const name = String(plan.title).replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Club plan";
  const ascii = name.replace(/[^A-Za-z0-9 _-]+/g, "").trim() || "Club plan";
  return new Response(planIcs(plan as Parameters<typeof planIcs>[0], base, new URL(base).host), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ascii}.ics"; filename*=UTF-8''${encodeURIComponent(name)}.ics`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
