import { currentUser } from "@/lib/auth";
import { exportData } from "@/lib/export";

export const dynamic = "force-dynamic";

/* Everything Connect holds about the signed-in person, as one JSON file (lib/export.ts says what goes in). */
export async function GET() {
  const me = await currentUser();
  if (!me) return new Response("Sign in first.", { status: 401 });
  return new Response(JSON.stringify(exportData(me), null, 2), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="connect-${me.id}.json"`, "Cache-Control": "no-store" },
  });
}
