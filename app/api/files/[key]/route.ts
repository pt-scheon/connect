import { currentUser } from "@/lib/auth";
import { fileFor } from "@/lib/fileaccess";
import { read } from "@/lib/files";

export const dynamic = "force-dynamic";

/* A chat attachment or a proof file, for the people allowed to see it (lib/fileaccess.ts). The browser keeps a copy
   but asks again each time it shows it (no-cache with an ETag), so someone who loses access cannot load it again. */
export async function GET(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const me = await currentUser();
  const key = (await params).key;
  const m = fileFor(key, me);
  if (!m) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  // A file never changes under its key, so its key is its tag: a check costs a lookup, not the bytes.
  const etag = `"${key}"`;
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
  const bytes = read(key);
  if (!bytes) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const inline = ["image", "video", "voice"].includes(m.kind) || m.file_type === "application/pdf" || String(m.file_type).startsWith("image/");
  const download = new URL(req.url).searchParams.has("download");
  const name = encodeURIComponent(m.file_name);
  // Videos and voice notes are played in pieces (and Safari insists on it), so answer byte ranges.
  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  let body = bytes, status = 200;
  const extra: Record<string, string> = { "Accept-Ranges": "bytes" };
  if (range) {
    const size = bytes.length;
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    if (!range[1] && !range[2]) { start = 0; end = size - 1; }
    end = Math.min(end, size - 1);
    if (start < 0 || start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    body = bytes.subarray(start, end + 1); status = 206;
    extra["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  return new Response(new Uint8Array(body), {
    status,
    headers: {
      ...extra,
      "Content-Type": m.file_type,
      "Content-Length": String(body.length),
      "Content-Disposition": `${inline && !download ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
      "Cache-Control": "private, no-cache",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      // Even if a file were opened directly, it cannot run scripts or load anything. (Chrome will not show a PDF
      // inside a sandbox, and PDFs are shown by the browser's own viewer, so they skip it.)
      "Content-Security-Policy": m.file_type === "application/pdf" ? "frame-ancestors 'none'"
        : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'",
    },
  });
}
