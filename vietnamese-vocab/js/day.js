// Study days start at 04:00 local time. A time is turned into its local wall clock minus 4 hours, read as if it were UTC:
// the UTC date of that value is the study day, whatever the time zone or daylight saving does (port of P034's wall clock).
export const DAY_START_HOUR = 4;
export const DAY_MS = 864e5;

export function wall(time) {
  const d = new Date(time);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
    - DAY_START_HOUR * 36e5;
}

/** The study day of a time, as whole days since 1970-01-01. */
export const dayOf = time => Math.floor(wall(time) / DAY_MS);

/** The real time a study day starts (local 04:00). */
export function dayStart(day) {
  const d = new Date(day * DAY_MS);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), DAY_START_HOUR).getTime();
}

/** "2026-12-04" for a study day. */
export const dayLabel = day => new Date(day * DAY_MS).toISOString().slice(0, 10);
