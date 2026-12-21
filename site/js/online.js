// Everything fetched over the internet, straight from the browser (every source below allows that: checked for
// CORS on 2026-12-13), cached in localStorage so reloading the page doesn't hammer anyone:
//   NWS api.weather.gov (US forecast)          points 1 day, grid 30 min
//   Open-Meteo forecast (outside the US)       30 min; also the time-zone lookup for a typed position
//   Open-Meteo air quality (CAMS aerosols)     1 h
//   NOAA SWPC Kp, now and forecast             5 min
//   Launch Library 2 (The Space Devs)          upcoming 30 min (10 min on reload), Starlink launches 2 h;
//                                              free tier: 15 requests / hour / IP
//   CelesTrak GP (ISS)                         8 h (CelesTrak: one download of the same data per 2 h)
//   CelesTrak SupGP Starlink (~5 MB)           only for 4 days after a Starlink launch, every 4 h
//   Comets (JPL SBDB)                          JPL doesn't allow browser requests: via the optional Cloudflare
//                                              Worker (api/comets), else the snapshot in data/comets.json
// Your position goes only to NWS and Open-Meteo, rounded to 0.01 deg (about 1 km), and only for the forecast.
import * as A from "./astrocalc.js";

const PREFIX = "astroweb1:";
const TIMEOUT = 8000;

// ------------------------------------------------------------------ storage (per-browser, may be unavailable)
export function load(key) {
  try { const s = localStorage.getItem(PREFIX + key); return s ? JSON.parse(s) : null; } catch { return null; }
}
export function save(key, v) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(v)); return true; } catch { return false; }
}

export class FetchError extends Error {}

function errText(ex) {
  if (ex instanceof FetchError) return ex.message;
  if (ex?.name === "AbortError") return "timed out";
  if (ex instanceof TypeError) return "no internet connection";
  return String(ex?.message || ex);
}
export { errText };

async function getText(url, timeout = TIMEOUT) {
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/geo+json, application/json" } });
    if (r.status === 429) throw new FetchError("busy (rate limit), try later");
    if (!r.ok) throw new FetchError(`server said ${r.status}`);
    return await r.text();
  } finally { clearTimeout(tm); }
}
const getJSON = async (url, timeout) => JSON.parse(await getText(url, timeout));

/** Cached fetch: fresh copy if younger than maxAge (s), else fetch; on failure, the old copy (with .stale) if any.
 *  minRetry: after a failure, don't try again for this long (s). */
async function cached(key, maxAge, fetcher, { minRetry = 120 } = {}) {
  const now = Date.now() / 1000;
  const c = load(key);
  if (c && now - c.t < maxAge) return c.data;
  if (c?.failT && now - c.failT < minRetry) {
    if (c.data !== undefined) return c.data;
    throw new FetchError(c.err || "unavailable");
  }
  try {
    const data = await fetcher();
    save(key, { t: now, data });
    return data;
  } catch (ex) {
    save(key, { ...(c || {}), t: c?.t ?? 0, failT: now, err: errText(ex) });
    if (c && c.data !== undefined) return c.data;
    throw ex;
  }
}

const r2 = (x) => x.toFixed(2);

// ------------------------------------------------------------------ where am I, and what time zone is that
/** Rough position from the optional Cloudflare Worker (from your internet address); null without it. */
export async function whereFromIP() {
  try {
    const d = await getJSON("api/where", 5000);
    if (!Number.isFinite(+d.lat) || !Number.isFinite(+d.lon)) return null;
    return { lat: +d.lat, lon: +d.lon, tz: d.timezone || null,
      name: [d.city, d.region, d.country].filter(Boolean).join(", ") };
  } catch { return null; }
}

/** Place search (Open-Meteo geocoding): [{name, lat, lon, tz}] */
export async function geocode(q) {
  const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=8&language=en&format=json&name=${encodeURIComponent(q)}`);
  return (d.results || []).map((r) => ({
    name: [r.name, r.admin1, r.country_code].filter(Boolean).join(", "),
    lat: r.latitude, lon: r.longitude, tz: r.timezone || null,
  }));
}

/** IANA zone for a position (Open-Meteo's lookup), or null offline. */
export async function zoneFor(lat, lon) {
  try {
    return await cached(`tz:${r2(lat)},${r2(lon)}`, 30 * 86400, async () => {
      const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${r2(lat)}&longitude=${r2(lon)}&timezone=auto&forecast_days=1&hourly=temperature_2m`);
      if (!d.timezone || d.timezone === "GMT") throw new FetchError("no zone");
      return d.timezone;
    });
  } catch { return null; }
}

// ------------------------------------------------------------------ weather
const parseIso = (s) => Date.parse(s) / 1000;

function dur(d) {                                     // ISO 8601 duration like P1DT6H or PT3H -> seconds
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(d) || [];
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+(m[3] || 0)) * 60;
}
function periods(values) {
  const out = [];
  for (const v of values || []) {
    const [s, d] = String(v.validTime || "").split("/");
    const t0 = parseIso(s);
    if (Number.isFinite(t0) && d) out.push([[t0, t0 + dur(d)], v.value]);
  }
  return out;
}
function expand(values) {
  const out = [];
  for (const [[t0, t1], v] of periods(values)) for (let t = t0; t < t1; t += 3600) out.push([t, v]);
  return out;
}

async function nwsGrid(lat, lon) {
  const pt = await cached(`nwspt:${r2(lat)},${r2(lon)}`, 86400, async () => {
    const p = (await getJSON(`https://api.weather.gov/points/${r2(lat)},${r2(lon)}`)).properties;
    return { url: p.forecastGridData, office: p.gridId || "" };
  }, { minRetry: 3600 });                             // outside the US: 404, don't keep asking
  const g = await cached(`nwsgrid3:${pt.url}`, 1800, async () => {
    const pr = (await getJSON(pt.url)).properties;
    const keep = {};
    for (const k of ["temperature", "dewpoint", "skyCover", "probabilityOfPrecipitation", "windSpeed", "windGust",
      "minTemperature", "weather", "quantitativePrecipitation"]) keep[k] = { values: pr[k]?.values || [] };
    return keep;
  });
  return { ...g, _office: pt.office, _t: load(`nwsgrid3:${pt.url}`)?.t ?? null };   // _t: when it was fetched (a failed refresh keeps the old one)
}

async function openMeteoHourly(lat, lon) {
  const vars = "temperature_2m,dew_point_2m,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,"
    + "precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,weather_code";
  return cached(`om4:${r2(lat)},${r2(lon)}`, 1800, async () => {
    const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${r2(lat)}&longitude=${r2(lon)}&hourly=${vars}`
      + "&timezone=GMT&forecast_days=8&wind_speed_unit=kmh");
    return d.hourly;
  });
}

/** Open-Meteo's cloud layers {t[], lo[], mid[], hi[]} (% of the sky; high = cirrus level, above about 8 km), or null
 *  when it can't be had. NWS gives only the total, so in the US this is a second request, used for the high cloud. */
async function cloudLayers(lat, lon) {
  try {
    const h = await openMeteoHourly(lat, lon);
    if (!h.cloud_cover_high) return null;
    return { t: h.time.map((s) => parseIso(s + ":00Z")), lo: h.cloud_cover_low, mid: h.cloud_cover_mid, hi: h.cloud_cover_high };
  } catch { return null; }
}

const cloudCode = (c) => (c < 6 ? "CLR" : c < 25 ? "FEW" : c < 50 ? "SCT" : c < 88 ? "BKN" : "OVC");

/** The night's forecast (NWS in the US, else Open-Meteo): night low, dew point at the low, clouds, rain chance,
 *  wind / gust, aerosols. For twilight by day, for 2-4 h ahead at night. `night` from sky.night(). */
export async function weather(lat, lon, now, night) {
  let w0, w1, low0, low1, when;
  if (!night) { [w0, w1, low0, low1, when] = [now, now + 6 * 3600, now, now + 12 * 3600, "next 6 h"]; }
  else {
    [low0, low1] = [night.start, night.end];
    if (now < night.start) {
      w0 = night.start;
      w1 = (night.ast_eve || night.nau_eve || { t: night.start + 5400 }).t;
      when = "twilight";
    } else [w0, w1, when] = [now + 2 * 3600, now + 4 * 3600, "in 2–4 h"];
  }
  const res = { when, w0, w1 };
  const w0h = Math.floor(w0 / 3600) * 3600, w1h = Math.max(w1, w0h + 3600);
  let series, mins = [];
  try {
    const grid = await nwsGrid(lat, lon);
    series = {};
    for (const k of ["temperature", "dewpoint", "skyCover", "probabilityOfPrecipitation", "windSpeed", "windGust"]) {
      series[k] = expand(grid[k]?.values);
    }
    mins = periods(grid.minTemperature?.values).filter(([[a, b], v]) => a < low1 && b > low0 && v != null);
    res.office = `NWS ${grid._office}`;
  } catch (exNws) {
    const h = await openMeteoHourly(lat, lon);        // throws when that fails too
    const ts = h.time.map((s) => parseIso(s + ":00Z"));
    const col = (k) => ts.map((t, i) => [t, h[k][i]]);
    series = { temperature: col("temperature_2m"), dewpoint: col("dew_point_2m"), skyCover: col("cloud_cover"),
      probabilityOfPrecipitation: col("precipitation_probability"), windSpeed: col("wind_speed_10m"),
      windGust: col("wind_gusts_10m") };
    res.office = "Open-Meteo";
  }
  const inWin = (k, a, b) => series[k].filter(([t, v]) => a <= t && t < b && v != null).map(([, v]) => v);
  const temps = series.temperature.filter(([t, v]) => low0 <= t && t < low1 && v != null);
  const tmin = temps.length ? temps.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
  if (mins.length) {
    const best = mins.reduce((a, b) => {
      const ov = (p) => Math.min(p[0][1], low1) - Math.max(p[0][0], low0);
      return ov(b) > ov(a) ? b : a;
    });
    res.low_f = best[1] * 9 / 5 + 32;
  } else if (tmin) res.low_f = tmin[1] * 9 / 5 + 32;
  if (tmin) {
    const dp = series.dewpoint.filter(([t, v]) => Math.abs(t - tmin[0]) < 1800 && v != null);
    if (dp.length) res.dew_f = dp[0][1] * 9 / 5 + 32;
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const sky = inWin("skyCover", w0h, w1h);
  if (sky.length) { res.cloud_pct = avg(sky); res.cloud_code = cloudCode(res.cloud_pct); }
  const L = await cloudLayers(lat, lon);
  if (L) {
    const at = L.t.map((t, i) => (w0h <= t && t < w1h ? i : -1)).filter((i) => i >= 0 && L.hi[i] != null);
    if (at.length) {
      res.high_pct = avg(at.map((i) => L.hi[i]));
      res.lowmid_pct = avg(at.map((i) => Math.max(L.lo[i] ?? 0, L.mid[i] ?? 0)));
    }
  }
  const pop = inWin("probabilityOfPrecipitation", w0h, w1h);
  if (pop.length) res.pop = Math.max(...pop);
  const ws = inWin("windSpeed", w0h, w1h);
  if (ws.length) res.wind_mph = Math.max(...ws) * 0.621371;
  const wg = inWin("windGust", w0h, w1h);
  if (wg.length) res.gust_mph = Math.max(...wg) * 0.621371;
  try { res.air = await air(lat, lon, w0h, w1h); } catch (ex) { res.air_error = errText(ex); }
  return res;
}

/** Hourly forecast for the prospects and the merit lab: {src, t[], cloud[] %, hi[] % and lomid[] % (Open-Meteo's high
 *  cloud and the larger of its low and mid; null when unknown), temp[] C, dew[] C, pop[] %, wind[] km/h,
 *  gust[] km/h, fog[] (0 none, 1 patchy / isolated, 2 areas or more), qpf[] mm in that hour, ptype[] ("rain", "showers",
 *  "drizzle", "snow", "freezing rain", "thunderstorms" or null)}. NWS in the US, else Open-Meteo. */
export async function forecastSeries(lat, lon) {
  try {
    const g = await nwsGrid(lat, lon);
    const maps = {};
    for (const [k, key] of [["temperature", "temp"], ["dewpoint", "dew"], ["skyCover", "cloud"],
      ["probabilityOfPrecipitation", "pop"], ["windSpeed", "wind"], ["windGust", "gust"]]) {
      maps[key] = new Map(expand(g[k]?.values));
    }
    const fog = new Map();
    for (const [t, v] of expand(g.weather?.values)) {
      let f = 0;
      for (const w of v || []) {
        if (!/fog/.test(w?.weather || "")) continue;
        const weak = /patchy|isolated|slight_chance|chance/.test(w.coverage || "");
        f = Math.max(f, weak ? 1 : 2);
      }
      fog.set(t, f);
    }
    // precipitation: NWS gives amounts per period (spread evenly over its hours) and the kind in the weather words
    const qpf = new Map();
    for (const [[t0, t1], v] of periods(g.quantitativePrecipitation?.values)) {
      for (let x = t0; x < t1; x += 3600) qpf.set(x, (v || 0) / ((t1 - t0) / 3600));
    }
    const ptype = new Map();
    for (const [t, v] of expand(g.weather?.values)) {
      const w = (v || []).map((x) => x?.weather || "");
      const k = w.find((x) => /thunder/.test(x)) ? "thunderstorms" : w.find((x) => /freezing|sleet/.test(x)) ? "freezing rain"
        : w.find((x) => /snow/.test(x)) ? "snow" : w.find((x) => /rain_showers/.test(x)) ? "showers"
          : w.find((x) => /^rain/.test(x)) ? "rain" : w.find((x) => /drizzle/.test(x)) ? "drizzle" : null;
      ptype.set(t, k);
    }
    const t = [...maps.temp.keys()].sort((a, b) => a - b);
    const col = (m) => t.map((x) => (m.has(x) ? m.get(x) : null));
    const L = await cloudLayers(lat, lon), hi = new Map(), lomid = new Map();
    if (L) L.t.forEach((x, i) => { hi.set(x, L.hi[i]); lomid.set(x, Math.max(L.lo[i] ?? 0, L.mid[i] ?? 0)); });
    return { src: `NWS ${g._office}`, fetched: g._t, t, temp: col(maps.temp), dew: col(maps.dew), cloud: col(maps.cloud),
      hi: col(hi), lomid: col(lomid),
      pop: col(maps.pop), wind: col(maps.wind), gust: col(maps.gust), fog: t.map((x) => fog.get(x) ?? 0),
      qpf: t.map((x) => qpf.get(x) ?? 0), ptype: t.map((x) => ptype.get(x) ?? null) };
  } catch {
    const h = await openMeteoHourly(lat, lon);
    const t = h.time.map((s) => parseIso(s + ":00Z"));
    return { src: "Open-Meteo", fetched: load(`om4:${r2(lat)},${r2(lon)}`)?.t ?? null, t, temp: h.temperature_2m, dew: h.dew_point_2m, cloud: h.cloud_cover,
      hi: h.cloud_cover_high, lomid: t.map((_, i) => Math.max(h.cloud_cover_low?.[i] ?? 0, h.cloud_cover_mid?.[i] ?? 0)),
      pop: h.precipitation_probability, wind: h.wind_speed_10m, gust: h.wind_gusts_10m,
      fog: (h.weather_code || []).map((c) => (c === 45 || c === 48 ? 2 : 0)),
      qpf: (h.precipitation || []).map((v) => v || 0), ptype: (h.weather_code || []).map(wmoPrecip) };
  }
}

/** WMO weather code -> kind of precipitation (null: none) */
function wmoPrecip(c) {
  return c >= 95 ? "thunderstorms" : c === 85 || c === 86 || (c >= 71 && c <= 77) ? "snow" : c >= 80 && c <= 82 ? "showers"
    : c === 66 || c === 67 || c === 56 || c === 57 ? "freezing rain" : c >= 61 && c <= 65 ? "rain" : c >= 51 && c <= 55 ? "drizzle" : null;
}

/** Hourly CAMS aerosols: {t[], aod[], dust[], pm25[]} */
export async function airSeries(lat, lon) {
  const h = await airHourly(lat, lon);
  return { t: h.time.map((s) => parseIso(s + ":00Z")), aod: h.aerosol_optical_depth, dust: h.dust, pm25: h.pm2_5 };
}

function airHourly(lat, lon) {
  return cached(`air:${lat.toFixed(1)},${lon.toFixed(1)}`, 3600, async () => (await getJSON(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${r2(lat)}&longitude=${r2(lon)}`
    + "&hourly=pm2_5,aerosol_optical_depth,dust&timezone=GMT&forecast_days=5")).hourly);
}

async function air(lat, lon, a, b) {
  const h = await airHourly(lat, lon);
  const ts = h.time.map((t) => parseIso(t + ":00Z"));
  let pick = ts.map((t, i) => (a <= t && t < b ? i : -1)).filter((i) => i >= 0);
  if (!pick.length) {
    const i = ts.reduce((bi, t, k) => (Math.abs(t - a) < Math.abs(ts[bi] - a) ? k : bi), 0);
    if (Math.abs(ts[i] - a) > 3 * 3600) throw new FetchError("no aerosol forecast that far ahead");
    pick = [i];
  }
  const av = (k) => { const v = pick.map((i) => h[k][i]).filter((x) => x != null); return v.length ? v.reduce((x, y) => x + y) / v.length : null; };
  const aod = av("aerosol_optical_depth");
  const word = aod == null ? null : aod < 0.1 ? "clear" : aod < 0.2 ? "slight haze" : aod < 0.4 ? "hazy"
    : aod < 1 ? "smoky/dusty" : "thick smoke/dust";
  return { aod, dust: av("dust"), pm25: av("pm2_5"), word };
}

// ------------------------------------------------------------------ space weather
const KP_POLE = [80.85, -72.68];                    // north geomagnetic (dipole) pole, IGRF 2025

/** Magnetic latitude here and the Kp needed to see an aurora low on the poleward horizon by eye. */
export function kpNeeded(lat, lon) {
  const D = Math.PI / 180;
  const ml = Math.asin(Math.sin(lat * D) * Math.sin(KP_POLE[0] * D)
    + Math.cos(lat * D) * Math.cos(KP_POLE[0] * D) * Math.cos((lon - KP_POLE[1]) * D)) / D;
  // Visible-aurora view line: the oval's equatorward edge (66.5 - 2.05 Kp deg magnetic latitude) seen low on the
  // poleward horizon from ~4.5 deg (~500 km) further south. Gives Kp ~4 Minneapolis, ~6 Chicago, ~7 Denver, which
  // matches the usual rules of thumb; an 8 deg offset was too hopeful for naked eyes.
  return { mag_lat: ml, need: (66.5 - 4.5 - Math.abs(ml)) / 2.05 };   // |ml|: the southern oval mirrors it
}

/** {kp (now), kp_time, rows: [[t (start of 3-hour block), Kp]]} observed and forecast */
export function kpData() {
  return cached("kp", 300, async () => {
    const lv = await getJSON("https://services.swpc.noaa.gov/json/planetary_k_index_1m.json");
    let fc = [];
    try { fc = await getJSON("https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json"); } catch { /* optional */ }
    const last = lv.length ? lv[lv.length - 1] : {};
    // The 1-minute estimate restarts near 0 at each 3-hour Kp block (00, 03, 06 … UTC) and climbs as the block goes on,
    // so "Kp now" is the highest estimate over the last 3 hours (Kp is a 3-hour index anyway).
    const tLast = parseIso(String(last.time_tag || "") + "Z");
    const recent = lv.filter((r) => parseIso(String(r.time_tag) + "Z") > tLast - 3 * 3600)
      .map((r) => +(r.estimated_kp ?? r.kp_index)).filter(Number.isFinite);
    const rows = [];
    for (const r of fc) {
      let tt, kp;
      if (Array.isArray(r)) { if (!r.length || r[0] === "time_tag") continue; [tt, kp] = r; }
      else if (r && typeof r === "object") { tt = r.time_tag; kp = r.kp; } else continue;
      const t = parseIso(String(tt).replace(" ", "T") + (String(tt).endsWith("Z") ? "" : "Z"));
      if (Number.isFinite(t) && Number.isFinite(+kp)) rows.push([t, +kp]);
    }
    return { kp: recent.length ? Math.max(...recent) : null, kp_time: last.time_tag || null, rows };
  });
}

/** Kp now and tonight's forecast maximum, and whether an aurora could be seen from here. */
export async function space(lat, lon, now, night, live) {
  const d = await kpData();
  const [a, b] = night ? [Math.max(now, night.start), night.end] : [now, now + 12 * 3600];
  const tonight = d.rows.filter(([t]) => t + 3 * 3600 > a && t < b).map(([, k]) => k);
  const kpMax = tonight.length ? Math.max(...tonight) : null;
  const { mag_lat: ml, need } = kpNeeded(lat, lon);
  const kpNow = live ? d.kp : null;
  const cands = [kpMax, kpNow != null && night && night.start <= now ? kpNow : null].filter((k) => k != null);
  const best = cands.length ? Math.max(...cands) : 0;
  // Kp tops out at 9: in a 9- or stronger storm, say "possible" even where the view line says more is needed
  const chance = best >= need ? "high" : best >= Math.min(need - 1, 8.67) ? "some" : "none";
  return { kp: kpNow, kp_time: d.kp_time, kp_max_tonight: kpMax, mag_lat: +ml.toFixed(1), kp_needed: +need.toFixed(1),
    chance };
}

// ------------------------------------------------------------------ aurora now: OVATION and the solar wind (NOAA SWPC)
// Kp is one number for the whole planet, averaged over 3 hours. For "is it happening now, here" NOAA has two better
// things, both free and open to browsers:
// - OVATION (ovation_aurora_latest.json): the chance of aurora overhead on a 1° grid, worked out from the solar wind
//   measured a million miles upstream, for some 30-90 minutes ahead. Updated every few minutes. About 150 KB.
// - the solar wind already shifted to its arrival time at Earth (propagated-solar-wind-1-hour.json, ~7 KB): the
//   magnetic field's north-south part Bz (south, negative, lets energy in) and the speed.
// OVATION's number is for aurora straight up; from most places you see it low on the poleward horizon, hundreds of
// miles away, so the useful number is the highest chance within sight (AUR.*Km). It tends to fall short in the very
// biggest storms (May 2024), so the Kp rules stay as a backstop. The thresholds are starting points, to tune against
// a real storm.
export const AUR = {
  overKm: 150, overPct: 30,         // overhead likely: this chance within this distance
  eyeKm: 500, eyePct: 25,           // likely by eye low on the horizon (the same ~500 km as kpNeeded's view line)
  camKm: 800, camPct: 10,           // a camera may catch it low on the horizon
  swBz: -10, swSpeed: 450,          // the solar wind "strongly favorable": Bz averaged over 30 min, km/s
};

/** OVATION's latest map, kept small: {obs, fc (unix s), cells: [index, chance, ...]} for the cells of 3% or more,
 *  index = (longitude 0-359) * 181 + (latitude + 90). */
export function ovation() {
  return cached("ovation", 300, async () => {
    const j = await getJSON("https://services.swpc.noaa.gov/json/ovation_aurora_latest.json");
    const cells = [];
    for (const [lo, la, a] of j.coordinates || []) if (a >= 3) cells.push(((lo % 360) + 360) % 360 * 181 + (la + 90), a);
    const t = (k) => parseIso(String(j[k] || "").replace(/Z?$/, "Z"));
    return { obs: t("Observation Time"), fc: t("Forecast Time"), cells };
  });
}

/** The solar wind due at Earth: {t (measured), arrive (at Earth), bz, bt (nT), speed (km/s), density (/cm³),
 *  bz30 (Bz averaged over its last 30 minutes), south_min (minutes Bz has been south without a break)}. */
export function solarWind() {
  return cached("solarwind", 120, async () => {
    const j = await getJSON("https://services.swpc.noaa.gov/products/geospace/propagated-solar-wind-1-hour.json");
    const head = j[0] || [], col = (n) => head.indexOf(n);
    const rows = j.slice(1).map((r) => ({ t: parseIso(String(r[col("time_tag")]).replace(/Z?$/, "Z")),
      arrive: parseIso(String(r[col("propagated_time_tag")]).replace(/Z?$/, "Z")),
      bz: num(r[col("bz")]), bt: num(r[col("bt")]), speed: num(r[col("speed")]), density: num(r[col("density")]) }))
      .filter((r) => Number.isFinite(r.t) && r.bz != null).sort((a, b) => a.t - b.t);
    if (!rows.length) throw new FetchError("no solar wind data");
    const last = rows[rows.length - 1], recent = rows.filter((r) => r.t > last.t - 1800);
    let south = 0;
    for (let i = rows.length - 1; i >= 0 && rows[i].bz < 0; i--) south = (last.t - rows[i].t) / 60 + 1;
    const speed = [...rows].reverse().find((r) => r.speed != null)?.speed ?? null;
    const density = [...rows].reverse().find((r) => r.density != null)?.density ?? null;
    return { t: last.t, arrive: Number.isFinite(last.arrive) ? last.arrive : null, bz: last.bz, bt: last.bt, speed, density,
      bz30: recent.reduce((a, r) => a + r.bz, 0) / recent.length, south_min: Math.round(south) };
  });
}
const num = (x) => (x == null || x === "" || !Number.isFinite(+x) ? null : +x);

/** The aurora chances around lat / lon from an OVATION map: {over, eye, cam} (the highest chance within AUR.overKm,
 *  eyeKm, camKm), and where the highest one in sight is: {at_lat, at_lon, at_km}. */
export function ovationAt(ov, lat, lon) {
  const out = { over: 0, eye: 0, cam: 0, at_lat: null, at_lon: null, at_km: null };
  const c = ov?.cells || [];
  for (let i = 0; i < c.length; i += 2) {
    const la = (c[i] % 181) - 90;
    if (Math.abs(la - lat) > 8) continue;           // 8° ~ 890 km: nothing farther is in sight
    const lo = Math.floor(c[i] / 181), a = c[i + 1], km = distKm(lat, lon, la, lo > 180 ? lo - 360 : lo);
    if (km > AUR.camKm) continue;
    if (a > out.cam || (a === out.cam && km < out.at_km)) Object.assign(out, { cam: a, at_lat: la, at_lon: lo > 180 ? lo - 360 : lo, at_km: Math.round(km) });
    if (km <= AUR.eyeKm && a > out.eye) out.eye = a;
    if (km <= AUR.overKm && a > out.over) out.over = a;
  }
  return out;
}

/** The solar wind is "strongly favorable" for aurora: Bz well south for half an hour, and fast. */
export const swStrong = (sw) => !!sw && sw.bz30 <= AUR.swBz && (sw.speed ?? 0) >= AUR.swSpeed;

/** Aurora now around lat / lon: {ov: ovationAt(...) + {obs, fc}, sw: solarWind(), level: "over" | "eye" | "cam" |
 *  null}. Either source may be missing (null); throws only when both are. */
export async function auroraNow(lat, lon) {
  const [ov, sw] = await Promise.allSettled([ovation(), solarWind()]);
  if (ov.status === "rejected" && sw.status === "rejected") throw ov.reason;
  const at = ov.status === "fulfilled" ? { ...ovationAt(ov.value, lat, lon), obs: ov.value.obs, fc: ov.value.fc } : null;
  const level = !at ? null : at.over >= AUR.overPct ? "over" : at.eye >= AUR.eyePct ? "eye" : at.cam >= AUR.camPct ? "cam" : null;
  return { ov: at, sw: sw.status === "fulfilled" ? sw.value : null, level };
}

// ------------------------------------------------------------------ launches (Launch Library 2)
// Launch sites near enough to see a night launch from (km). LL2 location ids.
export const LAUNCH_SITES = [
  { id: 11, name: "Vandenberg", lat: 34.73, lon: -120.57 },
  { id: 12, name: "Cape Canaveral", lat: 28.49, lon: -80.58 },
  { id: 27, name: "Kennedy", lat: 28.57, lon: -80.65 },
  { id: 143, name: "Starbase", lat: 25.99, lon: -97.15 },
  { id: 18, name: "Wallops", lat: 37.84, lon: -75.48 },
];
export const LAUNCH_RANGE_KM = 1200;
const LL2 = "https://ll.thespacedevs.com/2.3.0";

export function sitesNear(lat, lon) {
  return LAUNCH_SITES.filter((s) => distKm(lat, lon, s.lat, s.lon) < LAUNCH_RANGE_KM);
}
export function distKm(la1, lo1, la2, lo2) {
  const D = Math.PI / 180;
  const c = Math.sin(la1 * D) * Math.sin(la2 * D) + Math.cos(la1 * D) * Math.cos(la2 * D) * Math.cos((lo2 - lo1) * D);
  return 6371 * Math.acos(Math.min(1, Math.max(-1, c)));
}
export function bearing(la1, lo1, la2, lo2) {
  const D = Math.PI / 180, dl = (lo2 - lo1) * D;
  const y = Math.sin(dl) * Math.cos(la2 * D);
  const x = Math.cos(la1 * D) * Math.sin(la2 * D) - Math.sin(la1 * D) * Math.cos(la2 * D) * Math.cos(dl);
  return ((Math.atan2(y, x) / D) + 360) % 360;
}

/** Upcoming launches from the given sites; reload = the page was just opened (refresh after 10 min, not 30). */
export async function launches(sites, reload) {
  if (!sites.length) return [];
  const ids = sites.map((s) => s.id).sort((a, b) => a - b).join(",");
  const d = await cached(`ll2up:${ids}`, reload ? 600 : 1800, async () => {
    const q = new URLSearchParams({ location__ids: ids, limit: 15, mode: "detailed" });
    const r = await getJSON(`${LL2}/launches/upcoming/?${q}`, 15000);
    return (r.results || []).map(slimLaunch).filter(Boolean);
  }, { minRetry: 900 });
  return d;
}

function slimLaunch(r) {
  const t = parseIso(r.net);
  if (!Number.isFinite(t)) return null;
  const name = r.name || "";
  const i = name.indexOf(" | ");
  const rocket = i >= 0 ? name.slice(0, i) : name, mission = i >= 0 ? name.slice(i + 3) : "";
  const m = r.mission || {};
  const vids = [...(r.vid_urls || [])].sort((a, b) => (b.priority || 0) - (a.priority || 0))
    .filter((v) => /^https:\/\//.test(v.url || ""))
    .map((v) => ({ url: v.url, source: v.source || "", title: v.title || "",
      publisher: typeof v.publisher === "string" ? v.publisher : v.publisher?.name || "", live: !!v.live }));
  let img = r.image;
  img = img && typeof img === "object" ? img.thumbnail_url || img.image_url : null;
  const pad = r.pad || {};
  return { id: r.id, t, mission: mission || name, rocket, status: r.status?.abbrev || "",
    precision: r.net_precision?.name || "", status_text: r.status?.name || "",
    window: [r.window_start, r.window_end], pad: pad.name || "", loc_id: pad.location?.id ?? null,
    pad_lat: +pad.latitude, pad_lon: +pad.longitude,
    orbit: m.orbit?.name || "", mtype: m.type || "", desc: (m.description || "").slice(0, 900),
    prob: r.probability ?? null, wx: r.weather_concerns || null, image: img, videos: vids.slice(0, 4) };
}

/** Starlink launches anywhere in the last 4 days (for trains), every 2 h. */
export async function starlinkLaunches(now) {
  return cached("ll2sl", 2 * 3600, async () => {
    const q = new URLSearchParams({ search: "starlink", net__gte: new Date((now - 4 * 86400) * 1000).toISOString().slice(0, 19) + "Z",
      limit: 10, mode: "detailed" });
    const r = await getJSON(`${LL2}/launches/previous/?${q}`, 15000);
    const out = [];
    for (const x of r.results || []) {
      if (!["Success", "In Flight", "Partial Failure"].includes(x.status?.abbrev || "")) continue;
      const pad = x.pad || {};
      const t = parseIso(x.net), lat = +pad.latitude, lon = +pad.longitude;
      if (![t, lat, lon].every(Number.isFinite)) continue;
      const name = x.name || "";
      const g = /Group (\d+)-/.exec(name);
      out.push({ id: x.id, t, name: name.split(" | ")[1] || name, series: g ? g[1] : "", pad: pad.name || "",
        site: pad.location?.name || "", lat, lon });
    }
    return out;
  }, { minRetry: 1800 });
}

// ------------------------------------------------------------------ CelesTrak
/** OMM JSON; CelesTrak answers a repeat within 2 h with a short text note: FetchError("not updated") then. */
async function celestrak(url, timeout = 20000) {
  const text = (await getText(url, timeout)).trim();
  if (!text.startsWith("[")) {
    if (/not updated|limit requests/i.test(text)) throw new FetchError("not updated");
    throw new FetchError(`CelesTrak said: ${text.slice(0, 80)}`);
  }
  const recs = JSON.parse(text);
  if (!recs.length) throw new FetchError("CelesTrak: no elements");
  return recs;
}

export async function iss() {
  return cached("iss", 8 * 3600, async () => (await celestrak(
    "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=json"))[0], { minRetry: 7500 });
}

/** SpaceX's Starlink ephemerides (~5 MB); the caller turns them into trains and keeps only those. */
export async function starlinkSupGP() {
  return celestrak("https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=starlink&FORMAT=json", 60000);
}

// ------------------------------------------------------------------ comets
export async function comets() {
  return cached("comets", 86400, async () => {
    try {
      const d = await getJSON("api/comets", 20000);            // the Cloudflare Worker's relay of JPL's SBDB
      if (Array.isArray(d.comets)) return { comets: d.comets, asof: d.asof, via: "JPL SBDB (live)" };
    } catch { /* no Worker: the snapshot */ }
    const d = await getJSON("data/comets.json");
    return { comets: d.comets, asof: d.asof, via: `JPL SBDB snapshot of ${d.asof}` };
  }, { minRetry: 3600 });
}

export const jdNow = (t) => A.jdUtc(t);
