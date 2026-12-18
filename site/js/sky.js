// Tonight's sky: next rise / set of the Sun and Moon, the Moon's phase, and the sunset-to-sunrise night with each
// body's visibility. Port of Astro.sky / _next_events / _night / _segments / _runs in the original Python astro.py.
import * as A from "./astrocalc.js";
import * as Z from "./tz.js";
import { CFG as MCFG, crescentCredit } from "./merit.js";

const STEP = 120;                         // s between plot samples
export const ROWS = [["moon", "Moon"], ["core", "Core"], ["arm", "Arm"], ["venus", "Venus"], ["mars", "Mars"], ["jupiter", "Jupiter"],
  ["saturn", "Saturn"]];
const FULL_MOON_GREY = 0.40;              // display value of the plot background under a full Moon
const MOON_FADE_S = 1800;                 // moonlight ramps up over this after moonrise, down before moonset
const CORE_MOON_MAX = 0.036;              // core / arm are "dark" while moonlight (fraction of full) is below this (about 30% lit)
const CRESCENT_MIN = 0.5;                 // share of the merit's full crescent credit that gets the orange mark
const ARM_MIN_ALT = 20;                   // the winter arm is fainter: "dark" only once it is this high (deg), same Moon rule

const cache = new Map();                  // nights are reused by weather / Kp / events for the same place and hour

export function sky(lat, lon, now, zone, tzSource = "") {
  const out = { now, tz: Z.tzInfo(zone, now, tzSource), lat, lon };
  out.sun = nextEvents("sun", lat, lon, now, zone);
  out.moon = nextEvents("moon", lat, lon, now, zone);
  Object.assign(out.moon, A.moonPhase(now));
  out.moon.light = A.moonlightRatio(out.moon.phase_angle);
  out.night = night(lat, lon, now, zone);
  return out;
}

function nextEvents(body, lat, lon, now, zone) {
  const ev = A.crossings(body, now, now + 2 * 86400, lat, lon);
  const res = {};
  for (const [kind, sgn] of [["rise", 1], ["set", -1]]) {
    const e = ev.find((x) => x[1] === sgn);
    res[kind] = e ? { t: e[0], hhmm: Z.hhmm(e[0], zone), az: Math.round(e[2]) } : null;
  }
  const b = A.bodyAltAz(body, now, lat, lon);
  Object.assign(res, { alt: +b.alt.toFixed(1), az: +b.az.toFixed(1), up: b.alt > b.h0 });
  return res;
}

/** The night around `now` (or the coming one, by day): null under the midnight Sun or in polar night. */
export function night(lat, lon, now, zone) {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)},${zone},${Math.floor(now / 300)}`;
  if (cache.has(key)) return cache.get(key);
  const r = computeNight(lat, lon, now, zone);
  if (cache.size > 20) cache.clear();
  cache.set(key, r);
  return r;
}

function computeNight(lat, lon, now, zone) {
  const sunEv = A.crossings("sun", now - 30 * 3600, now + 40 * 3600, lat, lon);
  const sets = sunEv.filter((e) => e[1] < 0).map((e) => e[0]);
  const rises = sunEv.filter((e) => e[1] > 0).map((e) => e[0]);
  const altNow = A.bodyAltAz("sun", now, lat, lon).alt;
  const minOf = (a) => (a.length ? Math.min(...a) : null), maxOf = (a) => (a.length ? Math.max(...a) : null);
  let start, end;
  if (altNow < A.H0_SUN) {
    start = maxOf(sets.filter((t) => t <= now));
    end = minOf(rises.filter((t) => t > now));
  } else {
    start = minOf(sets.filter((t) => t > now));
    end = start == null ? null : minOf(rises.filter((t) => t > start));
  }
  if (start == null || end == null || end - start > 23 * 3600) return null;
  const n = Math.ceil((end - start) / STEP) + 1;
  const ts = Array.from({ length: n }, (_, k) => start + k * STEP);
  ts[n - 1] = end;
  const sunAlt = ts.map((t) => A.bodyAltAz("sun", t, lat, lon).alt);
  const tw = {};
  for (const [h, key] of [[-9, "nau"], [-18, "ast"]]) {
    const c = A.crossings("sun", start, end, lat, lon, h, 300);
    tw[key + "_eve"] = c.find((e) => e[1] < 0)?.[0] ?? null;
    tw[key + "_morn"] = [...c].reverse().find((e) => e[1] > 0)?.[0] ?? null;
  }
  let dark = sunAlt.map((a) => a < -18);
  for (const lim of [-12, -9]) if (!dark.some(Boolean)) dark = sunAlt.map((a) => a < lim);
  if (!dark.some(Boolean)) dark = sunAlt.map(() => true);

  // moonlight: phase only (constant for the night), ramped at real moonrise / moonset
  const mid = 0.5 * (start + end);
  const mph = A.moonPhase(mid);
  const ratio = A.moonlightRatio(mph.phase_angle);
  const rows = [];
  let moonF = null;
  for (const [body, name] of ROWS) {
    const alt = [], az = [], h0 = [];
    for (const t of ts) { const b = A.bodyAltAz(body, t, lat, lon); alt.push(b.alt); az.push(b.az); h0.push(b.h0); }
    const up = alt.map((a, k) => a > h0[k]);
    const ev = A.crossings(body, start, end, lat, lon, null, 300);
    const segs = segments(up, ts, ev, start, end);
    const cul = A.culmination(body, start, end, lat, lon);
    let apex = null;
    if (cul && cul[1] > interp(cul[0], ts, h0)) apex = { t: cul[0], alt: +cul[1].toFixed(1) };
    const row = { id: body, name, alt: alt.map((v) => +v.toFixed(1)), az: az.map((v) => +v.toFixed(1)), segs, apex,
      vis10: alt.some((a, k) => a > 10 && dark[k]),
      events: ev.map((e) => ({ t: e[0], kind: e[1] > 0 ? "rise" : "set", az: Math.round(e[2]), hhmm: Z.hhmm(e[0], zone) })) };
    if (body === "moon") {
      const f = new Array(n).fill(0);
      for (const s of segs) {
        ts.forEach((t, k) => {
          if (t < s.t0 || t > s.t1) return;
          let ramp = 1;
          if (s.rise) ramp = Math.min(ramp, (t - s.t0) / MOON_FADE_S);
          if (s.set) ramp = Math.min(ramp, (s.t1 - t) / MOON_FADE_S);
          f[k] = Math.min(1, Math.max(0, ramp));
        });
      }
      moonF = f.map((v) => v * ratio);
      row.phase = mph;
    }
    if (body === "venus") row.phase = A.venusPhase(mid);
    rows.push(row);
  }
  const core = rows[1];
  core.dark = runs(ts.map((t, k) => core.alt[k] > A.H0_STAR && sunAlt[k] < -18 && moonF[k] < CORE_MOON_MAX), ts);
  // a crescent low near its rise / set, worth at least CRESCENT_MIN of the merit's full crescent credit: orange on the Moon row
  const moonRow = rows[0], win = MCFG.crescentMin * 60;
  const near = (t) => moonRow.events.some((e) => (e.kind === "rise" ? t >= e.t && t - e.t <= win : t <= e.t && e.t - t <= win));
  moonRow.cres = runs(ts.map((t) => crescentCredit(t, lat, lon, near(t)) >= CRESCENT_MIN), ts);
  const arm = rows[2];
  arm.dark = runs(ts.map((t, k) => arm.alt[k] > ARM_MIN_ALT && sunAlt[k] < -18 && moonF[k] < CORE_MOON_MAX), ts);

  // 2-hour gridlines on whole even clock hours while it's night
  const g0 = tw.ast_eve ?? tw.nau_eve ?? start, g1 = tw.ast_morn ?? tw.nau_morn ?? end;
  const hours = [];
  const p0 = Z.parts(g0, zone);
  for (let t = Math.floor(g0) - p0.mi * 60 - p0.s; t < g1; t += 3600) {
    const p = Z.parts(t, zone);
    if (t > g0 && p.mi === 0 && p.h % 2 === 0) hours.push({ t, label: `${String(p.h).padStart(2, "0")}h` });
  }
  const lab = (t) => (t == null ? null : { t, hhmm: Z.hhmm(t, zone) });
  return {
    start, end, t0: ts[0], step: STEP, n,
    sun_alt: sunAlt.map((v) => +v.toFixed(2)), moonlight: moonF.map((v) => +v.toFixed(4)),
    moon_ratio: +ratio.toFixed(4), full_grey: FULL_MOON_GREY,
    sunset: lab(start), sunrise: lab(end),
    nau_eve: lab(tw.nau_eve), nau_morn: lab(tw.nau_morn), ast_eve: lab(tw.ast_eve), ast_morn: lab(tw.ast_morn),
    hours, rows,
  };
}

function interp(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  for (let k = 1; k < xs.length; k++) {
    if (x <= xs[k]) return ys[k - 1] + (ys[k] - ys[k - 1]) * (x - xs[k - 1]) / (xs[k] - xs[k - 1]);
  }
  return ys[ys.length - 1];
}

/** Runs where the body is up, with exact rise / set times from the crossings where they exist. */
function segments(up, ts, ev, start, end) {
  const segs = [], rises = ev.filter((e) => e[1] > 0).map((e) => e[0]), sets = ev.filter((e) => e[1] < 0).map((e) => e[0]);
  const nearest = (arr, t) => (arr.length ? arr.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a)) : null);
  const n = up.length;
  let i = 0;
  while (i < n) {
    if (!up[i]) { i++; continue; }
    let j = i;
    while (j + 1 < n && up[j + 1]) j++;
    let t0 = ts[i], t1 = ts[j];
    let r = i > 0 ? nearest(rises, t0) : null;
    let s = j < n - 1 ? nearest(sets, t1) : null;
    if (r != null && Math.abs(r - t0) <= 2 * STEP) t0 = r; else r = null;
    if (s != null && Math.abs(s - t1) <= 2 * STEP) t1 = s; else s = null;
    segs.push({ t0: Math.max(t0, start), t1: Math.min(t1, end), rise: r != null, set: s != null });
    i = j + 1;
  }
  return segs;
}

function runs(mask, ts) {
  const out = [];
  let i = 0;
  while (i < mask.length) {
    if (mask[i]) {
      let j = i;
      while (j + 1 < mask.length && mask[j + 1]) j++;
      out.push([ts[i], ts[j]]);
      i = j + 1;
    } else i++;
  }
  return out;
}
