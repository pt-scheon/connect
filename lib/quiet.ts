import type { Row } from "./db";

/* Quiet hours: a stretch of the day, in India time, when phone alerts stay silent. The inbox and messages still fill
   up; only the push to the phone waits. Calls can be let through. From 23 to 7 wraps past midnight. */
export const hourIST = (ms = Date.now()) => new Date(ms + 19800_000).getUTCHours();

/* Whether `hour` falls in the quiet stretch. Off when either end is missing or both are the same. */
export function inQuiet(from: number, to: number, hour: number): boolean {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from > 23 || to > 23 || from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/* Should an alert of this kind wait? A ringing call gets through when the person lets calls through. */
export function quietNow(u: Row | undefined, kind: "call" | "other", ms = Date.now()): boolean {
  if (!u || !inQuiet(Number(u.quiet_from ?? -1), Number(u.quiet_to ?? -1), hourIST(ms))) return false;
  return kind === "other" || !u.quiet_calls;
}

/* A setting as typed: an hour 0 to 23, or -1 for off. */
export const hourSetting = (v: unknown): number => {
  const s = String(v ?? "").trim();
  if (!/^\d{1,2}$/.test(s)) return -1;
  const n = Number(s);
  return n >= 0 && n <= 23 ? n : -1;
};

/* "11 pm" */
export const hourName = (h: number) => (h === 0 ? "12 am" : h < 12 ? `${h} am` : h === 12 ? "12 pm" : `${h - 12} pm`);
