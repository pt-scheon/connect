/* Weeks for check-ins (lib/checkins.ts), safe to use in the browser: a week is the Monday it starts, as days since 1970
   in India time. */
export const CHECKIN = { max: 500, weeks: 8 };
const DAY = 86400, IST = 19800;

/* The week a moment (seconds) falls in. */
export const weekOf = (t = Math.floor(Date.now() / 1000)) => { const d = Math.floor((t + IST) / DAY); return d - ((d + 3) % 7); };
/* "8 Dec": the Monday a week starts. */
export const weekLabel = (week: number) => new Date(week * DAY * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
