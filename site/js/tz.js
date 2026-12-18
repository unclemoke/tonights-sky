// Local time in a named IANA zone, from the browser's own time-zone database (Intl). The original looked the zone up
// from its GPS position; here the zone comes from the browser (your own location), from the place search, or from
// Open-Meteo's lookup for a typed latitude / longitude. Without any of those: the nautical zone by longitude.

const fmts = new Map();
function fmt(zone) {
  let f = fmts.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric", weekday: "short", timeZoneName: "short",
    });
    fmts.set(zone, f);
  }
  return f;
}

export function validZone(zone) {
  try { fmt(zone); return true; } catch { return false; }
}

/** The nautical zone by longitude, as an IANA name (Etc/GMT+8 is UTC-8: the sign is flipped in these names). */
export function nauticalZone(lon) {
  const h = Math.round(-lon / 15);
  return h === 0 ? "Etc/GMT" : `Etc/GMT${h > 0 ? "+" : ""}${h}`;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Local calendar parts of Unix time t (seconds) in zone. */
export function parts(t, zone) {
  const o = {};
  for (const p of fmt(zone).formatToParts(new Date(Math.round(t * 1000)))) o[p.type] = p.value;
  const y = +o.year, mo = +o.month, d = +o.day, h = +o.hour % 24, mi = +o.minute, s = +o.second;
  return { y, mo, d, h, mi, s, wd: o.weekday, abbr: o.timeZoneName || "",
    off: Math.round((Date.UTC(y, mo - 1, d, h, mi, s) - Math.floor(t) * 1000) / 60000) };
}

/** UTC offset in minutes at time t. */
export const offsetMin = (t, zone) => parts(t, zone).off;

const pad = (n) => String(n).padStart(2, "0");
export const hhmm = (t, zone) => { const p = parts(t, zone); return `${pad(p.h)}:${pad(p.mi)}`; };
export const hms = (t, zone) => { const p = parts(t, zone); return `${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`; };
/** strftime-ish: "%a %d %b" */
export const dayStr = (t, zone) => { const p = parts(t, zone); return `${p.wd} ${pad(p.d)} ${MON[p.mo - 1]}`; };
export const dayTimeStr = (t, zone) => `${dayStr(t, zone)} ${hhmm(t, zone)}`;
export const dateStr = (t, zone) => { const p = parts(t, zone); return `${pad(p.d)} ${MON[p.mo - 1]} ${p.y}`; };

/** Unix time of local wall-clock y-mo-d h:mi in zone (the earlier one if a DST change makes it ambiguous). */
export function localTime(y, mo, d, h = 0, mi = 0, zone) {
  const wall = Date.UTC(y, mo - 1, d, h, mi) / 1000;
  let t = wall - offsetMin(wall, zone) * 60;
  t = wall - offsetMin(t, zone) * 60;
  return t;
}

/** Local midnight of t's date (plus `days` days), as Unix time. */
export function localMidnight(t, zone, days = 0) {
  const p = parts(t, zone);
  const dt = new Date(Date.UTC(p.y, p.mo - 1, p.d + days));
  return localTime(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), 0, 0, zone);
}

export function tzInfo(zone, now, source) {
  const p = parts(now, zone), off = p.off;
  const abbr = /^[A-Za-z]/.test(p.abbr) && !/^GMT[+-]/.test(p.abbr) ? p.abbr : "";
  return { name: zone, offset_min: off, abbr, source,
    utc: `UTC${off >= 0 ? "+" : "-"}${Math.floor(Math.abs(off) / 60)}` + (off % 60 ? `:${pad(Math.abs(off) % 60)}` : "") };
}
