import { badgeKind, badgeSvg } from "@/lib/badge";

/* GET /api/badge/<project id>.svg  A README badge. Public: it says only what the project's public page says, and the
   same plain badge for any project that has no public page, so it never shows that a private project exists. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = /^(\d{1,9})(\.svg)?$/.exec((await params).id)?.[1];
  return new Response(badgeSvg(id ? badgeKind(id) : "plain"), {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      // GitHub's image proxy keeps a copy; five minutes keeps a new verdict from waiting long.
      "Cache-Control": "public, max-age=300, s-maxage=300",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
