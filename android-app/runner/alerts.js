// Tonight's Sky App: which alerts are due, worked out on the phone with the page's own code (sky.js, merit.js,
// events.js, sgp4lite.js, online.js). Pure functions: runner.js fetches and schedules, test/test_alerts.mjs checks.
//
// Only rare sights (the user's choice; no photography-merit alerts), in two groups, each with its own checkboxes:
//   Evening digest  one notification about an hour before sunset listing tonight's (and the next dawn's) sights, if any
//   Moment of       one per sight, `lead` minutes before it (aurora: when it's happening, in the dark)
// The items (ITEMS): twilight "jellyfish" launches at dusk / at dawn, all other launches, ISS passes and Starlink trains
// at dusk / at dawn (dawn: the Sun rising then, so after the middle of the night), and aurora in two kinds, each with
// its own Kp bar (auroraBars): "eye", overhead by naked eye likely; "cam", a camera may catch it low on the horizon.
//
//   jellyfish    twilight launches (Sun 0-21° below the horizon at the pad: bright twilight to the "jellyfish") whose
//                Events/Sights points (merit.js scoreEvents: distance x Sun-at-the-pad x clear sky) reach launchMin;
//                again if T-0 moves by 20 min or more after the alert went out (rule from the shelved Web Push trial)
//   other launch any other launch in the night here, timed to the minute, not under a cloudy forecast
//   ISS          passes at least issMinEl high and issMaxMag bright, not under a cloudy forecast
//   trains       Starlink trains (events.js), in the days after a launch, not under a cloudy forecast
//   aurora       digest: tonight's Kp forecast (or the live Kp) reaches the kind's bar
//                moment: while the Sun is 12°+ down (once a night per kind), any of: the live Kp reaches the bar;
//                NOAA's OVATION model gives the kind's chance within sight for the next hour (eye: AUR.overPct overhead;
//                cam: AUR.camPct within AUR.camKm); or the solar wind is strongly favorable (online.js swStrong) and the
//                live Kp is within 1 of the bar
import * as A from "../../site/js/astrocalc.js";
import * as Z from "../../site/js/tz.js";
import * as O from "../../site/js/online.js";
import * as S from "../../site/js/sgp4lite.js";
import * as E from "../../site/js/events.js";
import * as M from "../../site/js/merit.js";
import * as SKY from "../../site/js/sky.js";

export const DEFAULTS = {
  on: true,
  where: "device",            // "device": where the phone is; "fixed": cfg.fixed
  fixed: null,                // {lat, lon, name}
  lead: 30,                   // Moment of: minutes before the sight (one of LEADS)
  launchMin: 1.5, issMinEl: 40, issMaxMag: -2.5,
  v: 2,                       // 1.4: the digest / moment-of groups (migrate() reads 1.0-1.3 settings)
  // Evening digest (d...) and Moment of (m...), one key per item: dJellyDusk, mIssDawn, ...
  dJellyDusk: true, dJellyDawn: true, dLaunchOther: true, dIssDusk: true, dIssDawn: true, dTrainDusk: true, dTrainDawn: true,
  dAuroraEye: true, dAuroraCam: true,
  mJellyDusk: true, mJellyDawn: false, mLaunchOther: false, mIssDusk: true, mIssDawn: false, mTrainDusk: true, mTrainDawn: false,
  mAuroraEye: false, mAuroraCam: false,
  cloudSkip: 0.15,            // skip an ISS pass or a train when the forecast's clear-sky factor (merit.js, for bright sights) is below this
};

export const LEADS = [1, 5, 15, 30];
export const ITEMS = ["jellyDusk", "jellyDawn", "launchOther", "issDusk", "issDawn", "trainDusk", "trainDawn", "auroraEye", "auroraCam"];
export const keyOf = (g, item) => g + item.charAt(0).toUpperCase() + item.slice(1);       // ("m", "issDawn") -> "mIssDawn"

/** Settings with the defaults filled in; 1.0-1.3 settings (no v) moved over: the old evening alerts become Moment-of
 *  ones (dawn ones with their "also dawn"), the old dusk aurora alerts the digest's, the old "all night" ones Moment of. */
export function migrate(cfgIn) {
  const c = { ...(cfgIn || {}) };
  if (cfgIn && !cfgIn.v) {
    const was = (k, d) => (c[k] === undefined ? d : !!c[k]);
    const launch = was("launch", true), iss = was("iss", true), train = was("train", true);
    let eye = was("auroraEye", true), cam = was("auroraCam", true);
    if (c.aurora === false && c.auroraCam === undefined) eye = cam = false;                    // 1.0
    Object.assign(c, { mJellyDusk: launch, mJellyDawn: launch && was("launchDawn", false), mIssDusk: iss,
      mIssDawn: iss && was("issDawn", false), mTrainDusk: train, mTrainDawn: train && was("trainDawn", false),
      dAuroraEye: eye, dAuroraCam: cam, mAuroraEye: was("auroraEyeNight", false), mAuroraCam: was("auroraCamNight", false) });
    for (const k of ["auroraNow", "launch", "launchDawn", "iss", "issDawn", "train", "trainDawn", "aurora", "auroraEye", "auroraEyeNight",
      "auroraCam", "auroraCamNight"]) delete c[k];
  }
  const out = { ...DEFAULTS, ...c, v: DEFAULTS.v };
  if (!LEADS.includes(+out.lead)) out.lead = LEADS.reduce((a, b) => (Math.abs(b - out.lead) < Math.abs(a - out.lead) ? b : a));   // 20, 45 before 1.5
  return out;
}

export const LAUNCH_MOVED = 20 * 60;
const ISS_STD_MAG = -1.8;                                // as events.js
const PRISTINE = { zen: 0.005, card: { N: 0.005, E: 0.005, S: 0.005, W: 0.005 }, samples: {} };   // as app.js: darkness doesn't matter for bright sights
const KP_ANYWHERE = 8.67;                                // Kp 9-: "possible" anywhere (online.js space())
const HORIZON_S = 26 * 3600;                             // nothing further ahead than this is scheduled (the next runs will)
const DIGEST_BEFORE = 3600;                               // the digest: an hour before sunset,
const DIGEST_UNTIL = 2 * 3600;                           // or at once if found later, up to 2 h after sunset

/** The Kp each aurora kind needs here. eye: the oval's equatorward edge (66.5 - 2.05 Kp° magnetic latitude, as the
 *  page's overhead shimmer) reaches this magnetic latitude; capped at 9, the top of the scale. cam: one below the
 *  page's naked-eye view line (online.js kpNeeded; its "some chance"), capped at 9- (seen low almost anywhere then). */
export function auroraBars(lat, lon) {
  const { mag_lat: ml, need } = O.kpNeeded(lat, lon);
  const over = (66.5 - Math.abs(ml)) / 2.05;
  return { eye: Math.min(over, 9), cam: Math.min(need - 1, KP_ANYWHERE), overhead: over, horizon: need, mag_lat: ml };
}

const mi = (km) => Math.round(km * 0.621371);
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const dirWord = { N: "north", NNE: "north-northeast", NE: "northeast", ENE: "east-northeast", E: "east", ESE: "east-southeast",
  SE: "southeast", SSE: "south-southeast", S: "south", SSW: "south-southwest", SW: "southwest", WSW: "west-southwest", W: "west",
  WNW: "west-northwest", NW: "northwest", NNW: "north-northwest" };

/** The night's scores as the page works them out (merit.js), with launches, ISS passes and trains as events. */
export function scoreNight(place, night, now, data) {
  const { lat, lon, zone } = place, cfg = M.CFG;
  const wx = data.wx && wxOk(data.wx, night) ? data.wx : null;
  const evs = [];
  for (const L of data.launches || []) {
    const site = O.LAUNCH_SITES.find((s) => s.id === L.loc_id);
    const plat = Number.isFinite(L.pad_lat) ? L.pad_lat : site?.lat, plon = Number.isFinite(L.pad_lon) ? L.pad_lon : site?.lon;
    if (plat == null) continue;
    evs.push({ kind: "launch", t: L.t, dist_mi: O.distKm(lat, lon, plat, plon) * 0.621371, pad_lat: plat, pad_lon: plon,
      name: L.mission, L });
  }
  const o = { lat, lon, night, lp: PRISTINE, wx, air: null, kp: data.kp || null, kpNeed: O.kpNeeded(lat, lon), cfg, zone };
  const res = M.computeNight(o);
  const ev = M.evaluate(res, now, cfg);
  const sc = M.scoreEvents(o, res, ev, night, evs, now);
  const at = (t) => {
    let best = 0;
    res.steps.forEach((s, k) => { if (Math.abs(s.t - t) < Math.abs(res.steps[best].t - t)) best = k; });
    return res.steps[best];
  };
  // clear-sky factor for bright sights at t (1 without a forecast), and the forecast cloud (%) there
  const clear = (t) => {
    if (!wx || t < night.start || t > night.end) return 1;
    const f = at(t).f;
    return (f.wxcEye ?? f.wxc ?? 1) * (f.wxd ?? 1) * (f.wxr ?? 1);
  };
  const cloud = (t) => (wx && t >= night.start && t <= night.end ? at(t).w.cloud : null);
  return { o, res, sc, evs, wx, clear, cloud };
}

const wxOk = (wx, night) => wx?.t?.length && wx.t.some((t, i) => t + 3600 > night.start && t < night.end && wx.cloud?.[i] != null);

/** Every sight worth telling about from `now` on, whichever group wants it:
 *  [{item, kind, key, t, tol?, title, body, line}]  (line: its entry in the evening digest) */
export function sights(cfg, place, now, data, notes, night, s) {
  const { lat, lon, zone } = place, out = [];
  const hhmm = (t) => Z.hhmm(t, zone);
  const cloudTxt = (t) => { const c = s.cloud(t); return c == null ? "" : ` Forecast cloud ${Math.round(c)}%.`; };
  const wants = (item) => cfg[keyOf("d", item)] || cfg[keyOf("m", item)];
  const dawn = (t) => A.bodyAltAz("sun", t + 600, lat, lon).alt > A.bodyAltAz("sun", t - 600, lat, lon).alt;
  const DD = (t) => (dawn(t) ? "Dawn" : "Dusk");

  // ---- launches: twilight ones worth the points ("jellyfish"), and the rest in the night here
  if (["jellyDusk", "jellyDawn", "launchOther"].some(wants)) {
    for (const it of s.sc.items.filter((i) => i.kind === "launch")) {
      const e = s.evs.find((x) => x.t === it.t && x.name === it.name);
      const L = e?.L;
      if (!L || !["Second", "Minute", "Hour", ""].includes(L.precision || "")) continue;
      if (["Success", "Failure", "Partial Failure", "TBD"].includes(L.status)) continue;
      if (it.t < now + 120 || it.t > now + HORIZON_S) continue;
      const dep = -A.bodyAltAz("sun", it.t + 300, e.pad_lat, e.pad_lon).alt;
      const twilight = dep >= 0 && dep < M.CFG.ev.launchSunDeg[2];
      const jelly = twilight && it.score >= cfg.launchMin;
      notes.push(`launch ${it.name} ${hhmm(it.t)}: ${it.score.toFixed(2)} pts (${it.why}; weather ×${it.factor.toFixed(2)})${twilight ? "" : ", not twilight"}`);
      if (!jelly && it.factor < cfg.cloudSkip) continue;                     // a cloudy night: not worth it
      const item = jelly ? `jelly${DD(it.t)}` : "launchOther";
      const look = it.jelly === "jellyfish" ? `Sun ${dep.toFixed(0)}° down at the pad: a twilight "jellyfish" is likely`
        : it.jelly ? "late in the jellyfish window: the high plume may still catch the Sun"
          : dep < 0 ? "the Sun still up at the pad: the high plume may be lit"
            : dep < M.CFG.ev.launchSunDeg[0] ? "at dusk, in bright twilight" : twilight ? "in twilight" : "in the dark: the engine's flame";
      const dir = dirWord[S.compass(O.bearing(lat, lon, e.pad_lat, e.pad_lon))];
      const rocket = (L.rocket || "").replace(" Block 5", "");
      out.push({ item, key: `l:${L.id}`, kind: "launch", t: it.t,
        title: `Launch at ${hhmm(it.t)}${it.jelly ? ": twilight jellyfish" : ""}`,
        body: `${it.name} (${rocket}), ${Math.round(e.dist_mi)} mi away: look ${dir}, ${look}.`
          + `${cloudTxt(it.t)} Launch times slip: check the webcast.`,
        line: `${hhmm(it.t)} launch, ${it.name}${rocket ? ` (${rocket})` : ""}: ${Math.round(e.dist_mi)} mi ${dir}`
          + `${it.jelly ? ", twilight jellyfish likely" : jelly ? ", in twilight" : ""}` });
    }
  }

  // ---- ISS: bright, high passes
  if (["issDusk", "issDawn"].some(wants) && data.iss) {
    try {
      const sat = new S.Sat(data.iss);
      if (Math.abs(now - sat.epoch) < 14 * 86400) {
        const grid = S.sampleGrid(now, now + 24 * 3600, 10, lat, lon);
        for (const p of S.passes(sat, lat, lon, grid, { stdMag: ISS_STD_MAG })) {
          const v = p.vis;
          if (!v || v.t0 < now + 60) continue;
          const ok = v.max_el >= cfg.issMinEl && v.mag <= cfg.issMaxMag;
          const cl = s.clear(v.max_t);
          notes.push(`ISS ${hhmm(v.t0)}: ${v.max_el.toFixed(0)}° mag ${v.mag.toFixed(1)}${cl < 1 ? ` clear ×${cl.toFixed(2)}` : ""}`);
          if (!ok || cl < cfg.cloudSkip) continue;
          out.push({ item: `iss${DD(v.max_t)}`, key: `i:${Math.round(v.max_t)}`, kind: "iss", t: v.t0, tol: 600,
            title: `ISS at ${hhmm(v.t0)}: ${v.max_el.toFixed(0)}° high, magnitude ${v.mag.toFixed(1)}`,
            body: `Appears ${hhmm(v.t0)} in the ${dirWord[S.compass(v.az0)]}${v.from_shadow ? " (out of Earth's shadow)" : ""}, `
              + `highest ${hhmm(v.max_t)} in the ${dirWord[S.compass(v.max_az)]}, gone ${hhmm(v.t1)} in the ${dirWord[S.compass(v.az1)]}`
              + `${v.to_shadow ? " (into Earth's shadow)" : ""}.${cloudTxt(v.max_t)}`,
            line: `${hhmm(v.t0)} ISS, ${v.max_el.toFixed(0)}° high, magnitude ${v.mag.toFixed(1)}, from the ${dirWord[S.compass(v.az0)]}` });
        }
      } else notes.push("ISS elements too old");
    } catch (ex) { notes.push(`ISS: ${ex.message || ex}`); }
  }

  // ---- Starlink trains (events.js: SpaceX's ephemerides when we have them, else predicted from the launch)
  if (["trainDusk", "trainDawn"].some(wants) && (data.trains?.length || data.slLaunches?.length)) {
    try {
      const evs = E.events(lat, lon, now, zone, night, { trains: data.trains || [], slLaunches: data.slLaunches || [] }, false);
      for (const e of evs.filter((x) => x.kind === "train")) {
        if (e.start < now + 60 || e.start > now + HORIZON_S) continue;
        const cl = s.clear(e.start + 300);
        notes.push(`train ${hhmm(e.start)}: ${e.sub}${cl < 1 ? ` clear ×${cl.toFixed(2)}` : ""}`);
        if (cl < cfg.cloudSkip) continue;
        const fromLaunch = /^from launch/.test(e.sub);
        out.push({ item: `train${DD(e.start)}`, key: `t:${Math.round(e.start)}`, kind: "train", t: e.start, tol: 1500,
          title: `Starlink train at ${hhmm(e.start)}`,
          body: `${e.sub.replace(/ · /g, ", ")}.${fromLaunch ? " Predicted from the launch alone: look early and keep looking." : ""}`
            + `${cloudTxt(e.start)}`,
          line: `${hhmm(e.start)} Starlink train${fromLaunch ? " (predicted from the launch: look early)" : ""}` });
      }
    } catch (ex) { notes.push(`trains: ${ex.message || ex}`); }
  }

  // ---- aurora: two kinds. Digest: tonight's forecast (or the live Kp) reaches the bar. Moment of: the live Kp has,
  // and it's dark (Sun 12°+ down), or will be soon: then at dark
  if (data.kp && ["auroraEye", "auroraCam"].some(wants)) {
    const bars = auroraBars(lat, lon);
    const from = Math.max(now, night.start), rows = (data.kp.rows || []).filter(([t]) => t + 3 * 3600 > from && t < night.end);
    const kpMax = rows.length ? Math.max(...rows.map(([, k]) => k)) : null;
    const live = data.kp.kp ?? null;
    const ov = data.aur?.ov || null, sw = data.aur?.sw || null, strong = O.swStrong(sw);
    const pole = (s.res.pole === "S") ? "south" : "north";
    const c12 = A.crossings("sun", night.start, night.end, lat, lon, -12, 300);
    const darkFrom = c12.find((x) => x[1] < 0)?.[0] ?? night.start, darkTo = [...c12].reverse().find((x) => x[1] > 0)?.[0] ?? night.end;
    const f1 = (x) => x.toFixed(1);
    notes.push(`Kp: overhead by eye needs ${f1(bars.eye)}${bars.overhead > 9 ? ` (${f1(bars.overhead)}: top of the scale)` : ""}, `
      + `camera on the horizon ${f1(bars.cam)}; tonight's forecast max ${kpMax == null ? "?" : f1(kpMax)}, now ${live ?? "?"}`
      + (ov ? `; OVATION overhead ${ov.over}%, in sight ${ov.cam}%` : "")
      + (sw ? `; solar wind Bz ${sw.bz30.toFixed(1)} (30 min), ${Math.round(sw.speed ?? 0)} km/s${strong ? ", strongly favorable" : ""}` : ""));
    const darkSoon = now >= darkFrom - 1800;          // OVATION and the solar wind only speak for the next hour or so
    for (const k of ["eye", "cam"]) {
      const bar = bars[k], eye = k === "eye", item = eye ? "auroraEye" : "auroraCam";
      if (!wants(item)) continue;
      const what = eye
        ? (bars.overhead > 9 ? "Kp 9, the top of the scale, could bring it overhead even this far south; overhead isn't certain here"
          : `about Kp ${f1(bar)} puts it overhead here, bright enough for the naked eye`)
        : `about Kp ${f1(bar)} lets a camera catch it low to the ${pole} here (by eye, about ${f1(bars.horizon)})`;
      const best = Math.max(kpMax ?? -1, live ?? -1);
      if (best >= bar && now < night.end - 3600) {
        out.push({ item, key: `ad:${k}:${Math.round(night.start)}`, kind: "aurora-forecast", t: Math.max(now, darkFrom), digestOnly: true,
          line: `${eye ? "Aurora overhead likely" : `Aurora possible low to the ${pole} by camera`}, after dark `
            + `(Kp ${live != null && live >= bar && (kpMax ?? -1) < bar ? `now ${f1(live)}` : `forecast up to ${f1(kpMax)}`}, `
            + `${eye && bars.overhead > 9 ? "the top of the scale here" : `${f1(bar)} needed here`})` });
      }
      const byKp = live != null && live >= bar;
      const byOv = darkSoon && !!ov && (eye ? ov.over >= O.AUR.overPct : ov.cam >= O.AUR.camPct);
      const bySw = darkSoon && strong && live != null && live >= bar - 1;
      if ((byKp || byOv || bySw) && now < darkTo) {
        const t = Math.max(now, darkFrom);
        const swTxt = sw ? `the solar wind reaching Earth is ${strong ? "strongly favorable" : "ordinary"} (Bz ${sw.bz.toFixed(0)} nT, `
          + `${Math.round(sw.speed ?? 0)} km/s)` : "";
        const why = byKp ? `The live Kp has reached ${f1(live)}; ${what}.`
          : byOv ? `NOAA's aurora model (OVATION) gives ${eye ? `a ${ov.over}% chance overhead here`
            : `a ${ov.cam}% chance ${mi(ov.at_km)} mi to the ${pole}`} in the next hour${live != null ? ` (Kp ${f1(live)})` : ""}.`
          : `Kp is ${f1(live)}, close to the ${f1(bar)} needed here, and ${swTxt}: it may climb.`;
        out.push({ item, key: `an:${k}:${Math.round(night.start)}`, kind: "aurora-now", t, at: t, now: true,
          title: eye ? `Aurora now: overhead likely${byKp ? ` (Kp ${f1(live)})` : ""}`
            : `Aurora now: try a camera${byKp ? ` (Kp ${f1(live)})` : ""}`,
          body: `${why}${byKp && swTxt ? ` Now ${swTxt}.` : ""} ${eye ? "Look up and" : "Look low"} to the ${pole}, away from lights.`
            + `${cloudTxt(t)}` });
      }
    }
  }
  return out;
}

/** Everything worth an alert from `now` on: [{key, kind, t (the sight), at (the alert), title, body, tol?, now?}]
 *  The Moment-of alerts, and the evening digest (key dg:<sunset>, kind "digest"). */
export function wanted(cfgIn, place, now, data, notes = []) {
  const cfg = migrate(cfgIn);
  const { lat, lon, zone } = place;
  const night = SKY.night(lat, lon, now, zone);
  if (!night) { notes.push("no night here (midnight Sun or polar night)"); return []; }
  const s = scoreNight(place, night, now, data);
  const all = sights(cfg, place, now, data, notes, night, s);
  const out = [];
  for (const x of all) {
    if (x.digestOnly || !cfg[keyOf("m", x.item)]) continue;
    out.push({ key: x.key, kind: x.kind, t: x.t, at: x.at ?? x.t - cfg.lead * 60, title: x.title, body: x.body,
      ...(x.tol ? { tol: x.tol } : {}), ...(x.now ? { now: true } : {}) });
  }
  // the evening digest: tonight's sights, up to sunrise
  const dAt = night.start - DIGEST_BEFORE, dUntil = night.start + DIGEST_UNTIL;
  const tonight = all.filter((x) => cfg[keyOf("d", x.item)] && x.line && x.t >= dAt && x.t <= night.end)
    .sort((a, b) => (a.kind.startsWith("aurora") ? 1 : 0) - (b.kind.startsWith("aurora") ? 1 : 0) || a.t - b.t);
  if (tonight.length && now < dUntil - 120) {
    const word = { launch: "launch", iss: "ISS", train: "Starlink train" };
    const shorts = [...new Set(tonight.map((x) => (x.kind.startsWith("aurora") ? "aurora" : word[x.kind])))];
    out.push({ key: `dg:${Math.round(night.start)}`, kind: "digest", t: dUntil, at: dAt,
      title: `Tonight: ${shorts.join(", ")}`,
      body: `${tonight.map((x) => x.line).join(". ")}. Open the app to add any to your calendar.` });
  }
  return out;
}

/** A stable notification id (31-bit, away from the plugin's own 1001) for an alert key. */
export function idOf(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return 100000 + ((h >>> 0) % 2000000000);
}

/** What to schedule and cancel, given what's wanted and what was scheduled / sent before.
 *  state: {planned: {key: {id, at, t, title, body, kind}}, fired: {key: {t, at, kind}}}  ->  {schedule, cancel, state}
 *  covered: the kinds whose data came through this run (null: all); a scheduled alert of another kind is left alone
 *  rather than cancelled because a source was down. */
export function reconcile(want, state0, now, covered = null) {
  const planned = { ...(state0?.planned || {}) }, fired = { ...(state0?.fired || {}) };
  // what was due by now has gone off
  for (const [k, p] of Object.entries(planned)) {
    if (p.at <= now) { fired[k] = { t: p.t, at: p.at, kind: p.kind }; delete planned[k]; }
  }
  for (const [k, f] of Object.entries(fired)) if (f.at < now - 3 * 86400) delete fired[k];
  const schedule = [], keep = new Set();
  for (const w0 of want) {
    const w = { ...w0 };
    // passes and trains move a little as orbit data is refreshed: the same sight keeps its key
    if (w.tol) {
      const same = (o) => o.kind === w.kind && Math.abs(o.t - w.t) < w.tol;
      const k = Object.keys(planned).find((x) => same(planned[x])) || Object.keys(fired).find((x) => same(fired[x]));
      if (k) w.key = k;
    }
    if (w.unless && (fired[w.unless] || planned[w.unless])) continue;             // e.g. its dusk alert already told
    const f = fired[w.key];
    if (f) {
      if (w.kind !== "launch" || Math.abs(f.t - w.t) < LAUNCH_MOVED) continue;          // already sent
      w.title = w.title.replace(/^Launch at/, "Launch moved: now at");                   // T-0 moved: tell again
      w.key = `${w.key}@${Math.round(w.t)}`;
      if (fired[w.key]) continue;
    } else if (w.kind === "launch" && Object.entries(fired).some(([k, x]) => k.startsWith("l:") && Math.abs(x.t - w.t) < LAUNCH_MOVED)) {
      continue;                     // the same launch from the other source (Launch Library / RocketLaunch.live) already sent
    }
    let at = w.at;
    if (at <= now) {
      if (!w.now && w.t - now < 120) continue;                                           // too late to be of use
      at = now + 5;
    }
    const p = { id: idOf(w.key), at: Math.round(at), t: w.t, title: w.title, body: w.body, kind: w.kind };
    planned[w.key] = p;
    keep.add(w.key);
    schedule.push({ key: w.key, ...p });
  }
  const cancel = [];
  for (const [k, p] of Object.entries(planned)) {
    if (keep.has(k) || (covered && !covered.has(p.kind))) continue;
    cancel.push({ key: k, id: p.id });
    delete planned[k];
  }
  return { schedule, cancel, state: { planned, fired } };
}
