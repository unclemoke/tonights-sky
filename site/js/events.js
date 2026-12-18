// The upcoming-events list: eclipses and meteor showers (offline); launches, bright comets, ISS
// passes and fresh Starlink trains (from data online.js fetched). Port of Astro.events and friends in astro.py.
import * as A from "./astrocalc.js";
import * as S from "./sgp4lite.js";
import * as Z from "./tz.js";
import * as O from "./online.js";

const LAUNCH_SHIMMER_S = 5 * 60;          // night launches shimmer from T-5:00 to T+5:00
const LAUNCH_KEEP_S = 30 * 60;            // a launch stays listed (as +MM) this long after T-0
const LAUNCH_DAYS = 10;
const ECLIPSE_LEAD_DAYS = 7;
const SHOWER_INFO = { Quadrantid: [110, "Boötes (north-east, rises late)"], Perseid: [100, "Perseus (north-east)"],
  Geminid: [150, "Gemini (east, up all night)"] };
const COMET_MAG = 6.0;
const SAT_HOURS = 24, SAT_MIN_EL = 20.0, ISS_STD_MAG = -1.8;
const SL_RECENT_DAYS = 4, SL_MODEL_HOURS = 36, SL_TRAIN_N = 12, SL_TRAIN_ARC = 10.0;
const SL_INSERT = [540.0, 1700.0, 290.0];  // orbit insertion: s after launch, km downrange, km altitude
const SL_SERIES = { 1: [53.0, true], 2: [70.0, false], 3: [97.6, false], 4: [53.2, true], 6: [43.0, false],
  10: [53.0, true], 11: [53.0, false], 12: [43.0, false], 15: [70.0, false], 17: [97.6, false], 31: [30.5, false] };

function ev(title, start, end, timed, zone, o = {}) {
  const e = { title, sub: o.sub || "", kind: o.kind || "", start, end, timed, plus: !!o.plus,
    hhmm: timed ? Z.hhmm(start, zone) : "", date: Z.dayStr(start, zone), details: o.details || [], desc: o.desc || "",
    image: o.image || null, videos: o.videos || [], id: o.eid || "" };
  if (o.emph) {
    e.pink = o.dayPink === false ? [start, end] : [Z.localMidnight(start, zone), end];
    e.shimmer = o.shimmer || [start, end];
  }
  return e;
}

/** data: {launches, comets, iss, trains, slLaunches} as available; real: `now` is the real clock (not a picked time) */
export function events(lat, lon, now, zone, night, data, real) {
  let out = [];
  out = out.concat(eclipseEvents(lat, lon, now, zone));
  out = out.concat(showerEvents(now, zone));
  out = out.concat(launchEvents(lat, lon, now, zone, data.launches || []));
  out = out.concat(cometEvents(lat, lon, now, zone, night, data.comets));
  out = out.concat(satEvents(lat, lon, now, zone, data, real));
  const key = (e) => (e.timed ? e.start : Z.localMidnight(e.start, zone));
  out.sort((a, b) => key(a) - key(b) || (!a.timed) - (!b.timed));
  return out;
}

// ------------------------------------------------------------------ eclipses
const ecCache = new Map();
function eclipseEvents(lat, lon, now, zone) {
  const k = `${lat.toFixed(1)},${lon.toFixed(1)},${zone},${Math.floor(now / 3600)}`;
  if (ecCache.has(k)) return ecCache.get(k);
  const out = [];
  const when = (t) => Z.dayTimeStr(t, zone);
  for (const e of A.eclipses(now - 2 * 86400, now + (ECLIPSE_LEAD_DAYS + 2) * 86400)) {
    let details = [["Greatest eclipse (Earth)", when(e.t_max)]], start, end, title, sub, emph;
    if (e.kind === "solar") {
      const loc = A.solarLocal(e, lat, lon);
      title = `${cap(e.type)} solar eclipse`;
      if (loc) {
        const alt = (t) => `Sun ${A.bodyAltAz("sun", t, lat, lon).alt.toFixed(0)}° up`;
        details = [["Begins here", `${when(loc.start)}  (${alt(loc.start)})`],
          ["Maximum here", `${when(loc.max_t)}  (${alt(loc.max_t)})`],
          ["Ends here", `${when(loc.end)}  (${alt(loc.end)})`],
          ["Magnitude here", `${loc.mag.toFixed(2)} of the Sun's diameter`], ...details];
        [start, end] = [loc.start, loc.end];
        sub = loc.mag < 0.999 ? `${Math.round(loc.mag * 100)}% here` : "central here!";
        emph = true;
      } else {
        [start, end] = [e.t_max - 2 * 3600, e.t_max + 2 * 3600];
        sub = "not visible here";
        emph = e.type !== "partial";
      }
    } else {
      const semi = e.semi_par > 0 ? e.semi_par : e.semi_pen;
      [start, end] = [e.t_max - semi * 60, e.t_max + semi * 60];
      const vis = A.lunarVisible(e, lat, lon);
      const ph = [["Penumbral begins", -e.semi_pen], ["Partial begins", -e.semi_par], ["Total begins", -e.semi_tot],
        ["Maximum", 0], ["Total ends", e.semi_tot], ["Partial ends", e.semi_par], ["Penumbral ends", e.semi_pen]];
      details = [];
      for (const [lab, m] of ph) {
        if (lab !== "Maximum" && !m) continue;
        const t = e.t_max + m * 60, a = A.bodyAltAz("moon", t, lat, lon).alt;
        details.push([lab, `${when(t)}  (${a > -0.8 ? `Moon ${a.toFixed(0)}° up` : "Moon below horizon"})`]);
      }
      details.push([e.type !== "penumbral" ? "Umbral magnitude" : "Penumbral magnitude", e.mag.toFixed(2)]);
      title = `${cap(e.type)} lunar eclipse`;
      sub = e.type !== "penumbral" ? (vis ? "" : "not visible here") : "barely noticeable";
      emph = e.type !== "penumbral";
    }
    if (end < now || start - ECLIPSE_LEAD_DAYS * 86400 > now) continue;
    out.push(ev(title, start, end, true, zone, { emph, kind: "eclipse", sub, details, eid: `ecl-${Math.floor(e.t_max)}`,
      desc: "Computed in your browser (Meeus); times good to about a minute." }));
  }
  if (ecCache.size > 30) ecCache.clear();
  ecCache.set(k, out);
  return out;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ------------------------------------------------------------------ meteor showers
function showerEvents(now, zone) {
  const out = [];
  for (const [name, sl] of A.SHOWERS) {
    for (const dy of [-1, 0, 1]) {
      const t = A.sunLongitudeTime(sl, now + dy * 365.25 * 86400);
      const d0 = Z.localMidnight(t, zone, -1), d1 = Z.localMidnight(t, zone, 2);   // the night before, of, after
      if (d0 <= now && now < d1) {
        const [zhr, radiant] = SHOWER_INFO[name];
        const mp = A.moonPhase(t);
        const p = Z.parts(t, zone);
        out.push({ title: `${name} meteor shower`, sub: "", kind: "shower", start: now, end: d1, timed: false, plus: false,
          hhmm: "", id: `shower-${name}`, date: `peak ${Z.dayStr(t, zone)}`, image: null, videos: [],
          details: [["Peak", `${Z.dayStr(t, zone)}, around ${String(p.h).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`],
            ["Rate at best", `up to ~${zhr} an hour, under a perfect dark sky`], ["Radiant", radiant],
            ["Moon at peak", `${Math.round(mp.illum * 100)}% lit`], ["Best time", "after midnight, radiant high"]],
          desc: "Expect fewer. Expect a satellite. Expect your neck to hurt." });
        break;
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ launches
export function youtubeId(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  if (host === "youtu.be") return u.pathname.replace(/^\/+/, "").split("/")[0] || null;
  if (host === "youtube.com") {
    if (u.pathname === "/watch") return u.searchParams.get("v");
    const parts = u.pathname.replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length >= 2 && ["live", "embed", "shorts"].includes(parts[0])) return parts[1];
  }
  return null;
}

function launchEvents(lat, lon, now, zone, launches) {
  const out = [];
  for (const L of launches) {
    const t = L.t;
    if (t + LAUNCH_KEEP_S < now || t > now + LAUNCH_DAYS * 86400) continue;
    if (["Success", "Failure", "Partial Failure"].includes(L.status) && t < now - 600) continue;
    const timed = ["Second", "Minute", "Hour", ""].includes(L.precision);
    const night = A.bodyAltAz("sun", t, lat, lon).alt < A.H0_SUN;
    const site = O.LAUNCH_SITES.find((s) => s.id === L.loc_id);
    const siteName = site?.name || L.pad;
    const rk = (L.rocket || "").replace(" Block 5", "");
    const sub = `${siteName}, ${rk}` + (["Go", "", null].includes(L.status) ? "" : ` (${L.status})`);
    let win = "";
    const w0 = Date.parse(L.window?.[0]) / 1000, w1 = Date.parse(L.window?.[1]) / 1000;
    if (Number.isFinite(w0) && Number.isFinite(w1)) win = Z.hhmm(w0, zone) + (w1 > w0 + 60 ? ` – ${Z.hhmm(w1, zone)}` : " (instantaneous)");
    let look = "daylight launch";
    if (night) {
      const plat = Number.isFinite(L.pad_lat) ? L.pad_lat : site?.lat, plon = Number.isFinite(L.pad_lon) ? L.pad_lon : site?.lon;
      look = plat != null ? `night launch: look ${S.compass(O.bearing(lat, lon, plat, plon))}, ${Math.round(O.distKm(lat, lon, plat, plon) * 0.621371)} mi away`
        : "night launch";
    }
    const det = [["T-0", Z.dayTimeStr(t, zone) + (timed ? "" : ` (${L.precision})`)],
      ["Status", L.status_text || L.status || "?"], ["Window", win || "?"], ["Rocket", L.rocket || ""], ["Pad", L.pad || ""],
      ["Orbit", [L.orbit, L.mtype].filter(Boolean).join(" · ") || "?"], ["From here", look]];
    if (L.prob != null) det.push(["Weather go", `${L.prob}%` + (L.wx ? ` (${L.wx})` : "")]);
    const vids = (L.videos || []).map((v, k) => ({ k, url: v.url, youtube: youtubeId(v.url),
      label: `${v.publisher || v.source}: ${v.title || "webcast"}` + (v.live ? " (live)" : "") }));
    out.push(ev(L.mission, t, t + LAUNCH_KEEP_S, timed, zone, { emph: night && timed, kind: "launch", plus: true, sub,
      shimmer: [t - LAUNCH_SHIMMER_S, t + LAUNCH_SHIMMER_S], details: det, desc: L.desc, image: L.image, videos: vids,
      eid: `launch-${L.id}` }));
  }
  return out;
}

// ------------------------------------------------------------------ comets (two-body orbits)
const K_GAUSS = 0.01720209895;

/** [ra, dec, mag] (deg, deg, predicted total magnitude M1 + 5 log D + K1 log r) at Unix time t. */
export function cometRadecMag(c, t) {
  const jd = A.jde(A.jdUtc(t));
  const e = c.e, q = c.q, dt = jd - c.tp;
  let x, y;
  if (Math.abs(e - 1) < 1e-6) {                                   // parabola (Barker)
    const W = 3 * K_GAUSS / Math.sqrt(2 * q ** 3) * dt / 2;
    const Y = Math.cbrt(W + Math.sqrt(W * W + 1)), s = Y - 1 / Y;
    [x, y] = [q * (1 - s * s), 2 * q * s];
  } else if (e < 1) {
    const a = q / (1 - e);
    let M = K_GAUSS / a ** 1.5 * dt;
    M = ((M + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    let lo = -Math.PI, hi = Math.PI;
    for (let k = 0; k < 60; k++) { const mid = 0.5 * (lo + hi); if (mid - e * Math.sin(mid) - M < 0) lo = mid; else hi = mid; }
    const E = 0.5 * (lo + hi);
    [x, y] = [a * (Math.cos(E) - e), a * Math.sqrt(1 - e * e) * Math.sin(E)];
  } else {
    const a = q / (e - 1), M = K_GAUSS / a ** 1.5 * dt;
    const lim = Math.asinh(Math.abs(M) / e + 1) + 1;
    let lo = -lim - 1, hi = lim + 1;
    for (let k = 0; k < 80; k++) { const mid = 0.5 * (lo + hi); if (e * Math.sinh(mid) - mid - M < 0) lo = mid; else hi = mid; }
    const H = 0.5 * (lo + hi);
    [x, y] = [a * (e - Math.cosh(H)), a * Math.sqrt(e * e - 1) * Math.sinh(H)];
  }
  const D = Math.PI / 180;
  const p = A.orbitToEcl(x, y, c.w * D, c.om * D, c.i * D);
  const T = (jd - 2451545.0) / 36525;
  const earth = A.helioEcl("earth", T);
  const geo = [p[0] - earth[0], p[1] - earth[1], p[2] - earth[2]];
  const dist = Math.hypot(...geo), r = Math.hypot(...p);
  const P = A.precessionMatrix(T), q2 = A.ecl2000ToEqu2000(geo);
  const eq = [0, 1, 2].map((i) => P[i][0] * q2[0] + P[i][1] * q2[1] + P[i][2] * q2[2]);
  const [ra, dec] = A.xyzToRadec(eq);
  return [ra, dec, c.M1 + 5 * Math.log10(dist) + c.K1 * Math.log10(r)];
}

function cometEvents(lat, lon, now, zone, night, cm) {
  if (!night || !cm?.comets?.length) return [];
  const ts = Array.from({ length: night.n }, (_, k) => night.t0 + k * night.step);
  let tt = ts.filter((_, k) => night.sun_alt[k] < -9);
  if (!tt.length) tt = ts;
  const out = [];
  for (const c of cm.comets) {
    let best = null, mMin = Infinity;
    for (const t of tt) {
      let ra, dec, mag;
      try { [ra, dec, mag] = cometRadecMag(c, t); } catch { break; }
      if (!Number.isFinite(mag)) continue;
      const [alt, az] = A.altaz(ra, dec, lat, lon, A.jdUtc(t));
      if (alt > 10 && mag <= COMET_MAG) {
        mMin = Math.min(mMin, mag);
        if (!best || alt > best.alt) best = { t, alt, az };
      }
    }
    if (!best) continue;
    out.push({ title: `Comet ${c.name}`, sub: `mag ${mMin.toFixed(1)} (predicted)`, kind: "comet", start: now,
      end: night.end, timed: false, plus: false, hhmm: "", date: "", id: `comet-${c.name}`, image: null, videos: [],
      details: [["Predicted magnitude", `${mMin.toFixed(1)} (comets often disappoint)`],
        ["Highest in the dark", `${Z.hhmm(best.t, zone)}, ${best.alt.toFixed(0)}° up, azimuth ${best.az.toFixed(0)}°`],
        ["Perihelion", Z.dateStr(A.unixJd(c.tp), zone)], ["Orbit data", cm.via || "JPL SBDB"]],
      desc: "From JPL's orbit and magnitude parameters (two-body, no perturbations)." });
  }
  return out;
}

// ------------------------------------------------------------------ satellites: the ISS and Starlink trains
function satEvents(lat, lon, now, zone, data, real) {
  let cands = [];
  const grid30 = () => (grid30.g ||= S.sampleGrid(now - 900, now + SAT_HOURS * 3600, 30, lat, lon));
  try { cands = cands.concat(issCandidates(lat, lon, now, zone, data.iss)); } catch (ex) { console.warn("ISS", ex); }
  try { cands = cands.concat(trainCandidates(lat, lon, now, zone, data, grid30)); } catch (ex) { console.warn("Starlink", ex); }
  if (!real) return cands.filter((c) => c.ok).map((c) => ({ ...c.ev, id: `${c.kind}-${Math.floor(c.peak)}` }));
  return sticky(cands, now, lat, lon);
}

/** A pass listed once stays listed until it's over (kept per browser), matched to fresh numbers by kind, group and
 *  peak time. Only for the same place: picking a place more than ~50 km away starts afresh (a visitor
 *  jumps across the map). */
function sticky(cands, now, lat, lon) {
  const box = O.load("sticky");
  const same = box && box.at && O.distKm(box.at[0], box.at[1], lat, lon) < 50;
  const st = same ? box.passes || {} : {};
  for (const id of Object.keys(st)) if (st[id].end < now) delete st[id];
  const out = [], used = new Set();
  for (const [id, v] of Object.entries(st)) {
    const tol = v.kind === "iss" ? 600 : 1500;
    const m = cands.findIndex((c, i) => !used.has(i) && c.kind === v.kind && c.group === v.group && Math.abs(c.peak - v.peak) < tol);
    let e;
    if (m >= 0) {
      used.add(m);
      e = { ...cands[m].ev, id };
      if (!cands[m].ok) e.details = [...e.details, ["Now", "lower or more in shadow from here than when listed"]];
      Object.assign(v, { peak: cands[m].peak, ev: e, end: e.end });
    } else {
      e = { ...v.ev, details: [...v.ev.details, ["Now", "may not be visible from here any more"]] };
    }
    out.push(e);
  }
  cands.forEach((c, i) => {
    if (used.has(i) || !c.ok) return;
    const id = `${c.kind}-${Math.floor(c.peak)}`;
    const e = { ...c.ev, id };
    st[id] = { kind: c.kind, group: c.group, peak: c.peak, end: e.end, ev: e };
    out.push(e);
  });
  O.save("sticky", { at: [lat, lon], passes: st });
  return out;
}

function passEv(kind, title, sub, vis, zone, extra, desc, ok, group = "", slackS = 0) {
  const hms = (t) => Z.hms(t, zone);
  const det = [["Appears", `${hms(vis.t0)}  ${S.compass(vis.az0)}, ${vis.el0.toFixed(0)}° up` + (vis.from_shadow ? "  (out of Earth's shadow)" : "")],
    ["Highest", `${hms(vis.max_t)}  ${S.compass(vis.max_az)}, ${vis.max_el.toFixed(0)}° up`],
    ["Disappears", `${hms(vis.t1)}  ${S.compass(vis.az1)}, ${vis.el1.toFixed(0)}° up` + (vis.to_shadow ? "  (into Earth's shadow)" : "")],
    ...extra];
  const start = vis.t0 - slackS, end = vis.t1 + slackS;
  const e = ev(title, start, end, true, zone, { kind, sub, details: det, desc });
  e.pink = [start - 1800, end];                                      // pink the half hour before, rainbow during
  e.shimmer = [start, end];
  return { kind, group, peak: vis.max_t, ok, ev: e };
}

function issCandidates(lat, lon, now, zone, rec) {
  if (!rec) return [];
  const sat = new S.Sat(rec);
  const age = (now - sat.epoch) / 86400;
  if (Math.abs(age) > 14) return [];
  const grid = S.sampleGrid(now - 900, now + SAT_HOURS * 3600, 10, lat, lon);
  const out = [];
  for (const p of S.passes(sat, lat, lon, grid, { stdMag: ISS_STD_MAG })) {
    const v = p.vis;
    if (!v || v.t1 < now) continue;
    const sub = `${v.max_el.toFixed(0)}° max · ${S.compass(v.az0)} → ${S.compass(v.az1)}`;
    const extra = [["Brightness", `about magnitude ${v.mag.toFixed(1)}`], ["Distance at highest", `${v.rng.toFixed(0)} km`],
      ["Orbit data", `CelesTrak, ${age.toFixed(1)} days old`]];
    out.push(passEv("iss", "ISS", sub, v, zone, extra, "A bright, steady star moving fast: no blinking. From the latest "
      + "orbit elements (SGP4); good to seconds while they are fresh.", v.max_el >= SAT_MIN_EL, "iss"));
  }
  return out;
}

function trainCandidates(lat, lon, now, zone, data, grid30) {
  const out = [];
  const launches = (data.slLaunches || []).filter((L) => now - L.t < SL_RECENT_DAYS * 86400);
  const learned = O.load("sl_learned") || {};
  const matched = new Set();
  for (const tr of data.trains || []) {
    const [L, north] = matchLaunch(tr, launches);
    if (L) {
      matched.add(L.id);
      if (L.series) learned[L.series] = [+tr.inc.toFixed(1), north];
    }
    const sats = tr.members.slice(0, 30).map((r) => new S.Sat(r));
    const per = sats.map((s) => S.passes(s, lat, lon, grid30()));
    for (const c of trainClusters(per)) {
      if (c.t1 < now) continue;
      const sub = `${c.n} of ${tr.n} · ${c.max_el.toFixed(0)}° max · ${S.compass(c.az0)} → ${S.compass(c.az1)}`;
      const extra = [["Train", `${tr.n} satellites still bunched up (${tr.of} launched), ~${tr.alt.toFixed(0)} km up`],
        ["Seen sunlit, 20°+ up", `${c.n} of them`], ["First to last", `${((c.t1 - c.t0) / 60).toFixed(0)} min`]];
      if (L) extra.push(["Launch", `${L.name}, ${((c.max_t - L.t) / 86400).toFixed(1)} days before`]);
      extra.push(["Orbit data", `SpaceX's own ephemerides via CelesTrak (${tr.intdes})`]);
      out.push(passEv("train", "Possible Starlink train", sub, c, zone, extra, "A line of satellites, one after another "
        + "along the same path. Fresh trains spread out and fade over the days after launch.", c.ok, L ? `L${L.id}` : tr.intdes));
    }
  }
  O.save("sl_learned", learned);
  for (const L of launches) {
    if (matched.has(L.id) || now - L.t > SL_MODEL_HOURS * 3600 || L.t > now) continue;
    const [inc, north, how] = slPlane(L, learned);
    if (Math.abs(L.lat) > inc) continue;
    const [dt, down, alt] = SL_INSERT;
    const sat = S.synthetic(L.name, L.t, L.lat, L.lon, inc, alt, north, down, dt);
    for (const p of S.passes(sat, lat, lon, grid30())) {
      const v = p.vis;
      if (!v || v.t0 < L.t + 3600) continue;                     // deployed about an hour after launch
      const unc = 3 + 10 * (v.max_t - L.t) / 86400;              // min: deploy timing, then drag and raising
      if (v.t1 + unc * 60 < now) continue;
      const sub = `from launch · ${v.max_el.toFixed(0)}° max · ${S.compass(v.az0)} → ${S.compass(v.az1)}`;
      const extra = [["Uncertainty", `± ${unc.toFixed(0)} min: no tracking data yet, worked out from launch time and pad`],
        ["Launch", `${L.name}, ${L.site || L.pad}, ${((v.max_t - L.t) / 3600).toFixed(0)} h before`],
        ["Assumed orbit", `${inc.toFixed(1)}°, ${north ? "north" : "south"}bound from the pad (${how}), ~${alt.toFixed(0)} km`]];
      out.push(passEv("train", "Possible Starlink train", sub, v, zone, extra, "Predicted from the launch alone, so look early "
        + "and keep looking. Replaced by a pass from SpaceX's tracking data once that's published.", v.max_el >= SAT_MIN_EL,
      `L${L.id}`, unc * 60));
    }
  }
  return out;
}

function slPlane(L, learned) {
  if (learned[L.series]) return [learned[L.series][0], learned[L.series][1], `as Group ${L.series}'s last train`];
  if (SL_SERIES[L.series]) return [...SL_SERIES[L.series], `Group ${L.series}`];
  if (L.lon < -110) return [70.0, false, "a guess for Vandenberg"];
  if (L.lon < -95) return [30.5, false, "a guess for Starbase"];
  return [53.0, true, "a guess for Florida"];
}

/** The recent launch that made this train: the one whose plane (through the pad at launch, regressed by J2 since)
 *  lands on the train's. */
function matchLaunch(tr, launches) {
  let best = null, bestD = 3.0, bestNorth = null;
  for (const L of launches) {
    if (L.t > tr.epoch || Math.abs(L.lat) > tr.inc) continue;
    const days = (tr.epoch - L.t) / 86400;
    for (const north of [true, false]) {
      const s = S.synthetic("", L.t, L.lat, L.lon, tr.inc, SL_INSERT[2], north);
      const node = s.nodeo * 180 / Math.PI + S.nodeRate((SL_INSERT[2] + tr.alt) / 2, tr.inc) * days;
      const d = Math.abs((((tr.node - node + 180) % 360) + 360) % 360 - 180);
      if (d < bestD) [best, bestD, bestNorth] = [L, d, north];
    }
  }
  return [best, bestNorth];
}

function arcMembers(us, width) {
  const order = us.map((u, i) => i).sort((a, b) => us[a] - us[b]);
  const srt = order.map((i) => us[i]), n = srt.length;
  const ext = srt.concat(srt.map((u) => u + 360));
  let best = 0, bi = 0;
  for (let i = 0; i < n; i++) {
    let j = i;
    while (j < ext.length && ext[j] <= srt[i] + width) j++;
    if (j - i > best) [best, bi] = [j - i, i];
  }
  return Array.from({ length: best }, (_, k) => order[(bi + k) % n]);
}

const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Launch groups (COSPAR id) with many satellites still bunched up in one plane: fresh trains. */
export function findTrains(recs, now) {
  const groups = new Map();
  for (const r of recs) {
    const g = String(r.OBJECT_ID || "").slice(0, 8);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(r);
  }
  const out = [];
  for (const [gid, rs] of groups) {
    if (rs.length < SL_TRAIN_N) continue;
    let sats = [];
    for (const r of rs) { try { sats.push([new S.Sat(r), r]); } catch { /* skip */ } }
    if (sats.length < SL_TRAIN_N) continue;
    let cx = 0, cy = 0;
    for (const [s] of sats) { cx += Math.cos(s.nodeo); cy += Math.sin(s.nodeo); }
    const node0 = Math.atan2(cy, cx) * 180 / Math.PI;
    sats = sats.filter(([s]) => Math.abs((((s.nodeo * 180 / Math.PI - node0 + 180) % 360) + 360) % 360 - 180) < 2.0);
    if (sats.length < SL_TRAIN_N) continue;
    const idx = arcMembers(sats.map(([s]) => S.argLat(s, now)), SL_TRAIN_ARC);
    if (idx.length < SL_TRAIN_N) continue;
    const mem = idx.map((i) => sats[i]);
    out.push({ intdes: gid, n: mem.length, of: rs.length, inc: median(mem.map(([s]) => s.inclo * 180 / Math.PI)),
      node: ((node0 % 360) + 360) % 360, epoch: median(mem.map(([s]) => s.epoch)), alt: median(mem.map(([s]) => s.altKm())),
      members: mem.map(([, r]) => r) });
  }
  return out;
}

function trainClusters(per) {
  const items = per.flat().map((p) => [p.peak_t, p]).sort((a, b) => a[0] - b[0]);
  const clusters = [];
  let cur = [];
  for (const it of items) {
    if (cur.length && it[0] - cur[0][0] > 1200) { clusters.push(cur); cur = []; }
    cur.push(it);
  }
  if (cur.length) clusters.push(cur);
  const res = [];
  for (const c of clusters) {
    const vis = c.map(([, p]) => p.vis).filter(Boolean);
    if (!vis.length) continue;
    const first = vis.reduce((a, b) => (b.t0 < a.t0 ? b : a)), last = vis.reduce((a, b) => (b.t1 > a.t1 ? b : a));
    const top = vis.reduce((a, b) => (b.max_el > a.max_el ? b : a));
    const n = vis.filter((v) => v.max_el >= SAT_MIN_EL).length;
    res.push({ t0: first.t0, az0: first.az0, el0: first.el0, from_shadow: first.from_shadow, t1: last.t1, az1: last.az1,
      el1: last.el1, to_shadow: last.to_shadow, max_t: top.max_t, max_el: top.max_el, max_az: top.max_az, n, ok: n >= 3 });
  }
  return res;
}
