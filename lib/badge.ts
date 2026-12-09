import { get } from "./db";
import { RULES } from "./rules";

/* A small badge a team can put in its README: "connect. | shipped · live and in use", linking to the project's public
   page. Only projects the public pages show (shipped, not hidden, at an active college) get their own badge; any other
   number gets the same plain one, so a badge never tells anyone that a private project exists. */
export type BadgeKind = "live" | "demo" | "plain";

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
/* Close enough to Verdana at 11px, the badge font, for laying out; textLength makes the browser fit it exactly. */
const width = (s: string) => Math.ceil([...s].reduce((w, c) => w + (/[ilj.,:'|!]/.test(c) ? 3.6 : /[mwMW@]/.test(c) ? 9.6 : /[A-Z0-9]/.test(c) ? 7.6 : 6.6), 0));

const VALUES: Record<BadgeKind, string> = { live: "shipped · live and in use", demo: "shipped · working demo", plain: "built with your college" };

/* What a project's badge says, by the same rule as its public page (lib/public.ts). */
export function badgeKind(id: unknown): BadgeKind {
  const p = get(`SELECT p.pot FROM projects p JOIN colleges c ON c.id=p.college_id WHERE p.id=? AND p.status='shipped' AND p.hidden=0 AND c.status='active'`,
    Math.trunc(Number(id)) || 0);
  if (!p) return "plain";
  return p.pot >= RULES.live ? "live" : "demo";
}

/* The badge itself. `label` is the left half; the right half says what reviewers decided. */
export function badgeSvg(kind: BadgeKind, label = "connect."): string {
  const value = VALUES[kind];
  const lw = width(label) + 16, vw = width(value) + 16, w = lw + vw;
  const fill = kind === "plain" ? "#5c100c" : "#e60000";
  const t = (x: number, s: string, tw: number) =>
    `<text x="${x}" y="14" fill="#010101" fill-opacity=".3" textLength="${tw}" lengthAdjust="spacingAndGlyphs">${xml(s)}</text>` +
    `<text x="${x}" y="13" textLength="${tw}" lengthAdjust="spacingAndGlyphs">${xml(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${xml(`${label} ${value}`)}">` +
    `<title>${xml(`${label} ${value}`)}</title>` +
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-opacity=".12"/></linearGradient>` +
    `<clipPath id="r"><rect width="${w}" height="20" rx="4" fill="#fff"/></clipPath>` +
    `<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#0f0000"/><rect x="${lw}" width="${vw}" height="20" fill="${fill}"/><rect width="${w}" height="20" fill="url(#s)"/></g>` +
    `<g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" text-rendering="geometricPrecision">` +
    t(8, label, lw - 16) + t(lw + 8, value, vw - 16) + `</g></svg>`;
}
