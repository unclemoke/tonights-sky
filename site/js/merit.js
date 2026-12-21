// Night merit (lab version): a crude, tunable "is tonight worth the drive" score for night photography, and a separate
// points score for one-off events. The main page shows both as gauges beside the Moon (app.js); merit-lab.html shows the workings.
//
// LIGHT. One sky-brightness model instead of three multiplied factors. Everything is in units of the natural night sky
// at the zenith (about 22.0 mag/arcsec², the light-pollution atlas's own reference), so moonlight, twilight and city
// light simply add, and the darkness of a direction is the natural share of the sky's light there:
//     D = (natural / (natural + city + moon + twilight)) ^ gamma
//   moonlight   Krisciunas & Schaefer 1991 (PASP 103, 1033): brightest near the Moon, more of it in hazy air
//   twilight    rough fit to published zenith twilight (about 16 mag/arcsec² with the Sun 9° down, 18.5 at 12°,
//               20.5 at 15°, natural at 18°), brighter toward the Sun's side of the sky
//   city light  World Atlas 2016 zone here (the zenith) and along each compass direction (the horizon views)
// Each target is weighted by the darkness where it actually is: the core by the sky around the core, the aurora by
// the poleward view, the rest by the zenith.
//
// MERIT = sum over the night of  TV * WX * sum_i( w_i * V_i * D_i )  * hours
//   V_i  how much of target i there is (0..1, 20 for an eclipse), w_i its weight, D_i the darkness where it is
//   WX   cloud * haze * dew/fog * wind (each 0..1)
//   TV   2 from sunset until 3 h after astronomical darkness begins, 1 after
import * as A from "./astrocalc.js";
import * as Z from "./tz.js";

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const MI_KM = 1.609344;

export const CFG = {
  stepMin: 15,
  nights: 4,                       // tonight and the next 3
  // ---- light
  natNL: 54,                       // natural zenith sky (22.0 mag/arcsec² V) in nanolamberts, for the Moon model
  kClean: 0.15,                    // V-band extinction with no aerosol, mag per airmass (air + ozone)
  aodDefault: 0.08,                // when there's no aerosol forecast
  viewAlt: 25,                     // the four compass views look this high, deg
  minAlt: 10,                      // a target lower than this is treated as at this height for its sky brightness
  lpRings: [[0, 0.4], [10, 0.3], [30, 0.2], [60, 0.1]],   // [miles out, weight] of a compass view's city light
  gamma: 1,                        // darkness = natural share ^ gamma (raise to punish bright skies harder)
  moonGain: 1,                     // scale the Moon model (raise if half Moons feel worse than it says)
  twiGain: 1,
  eclipseBlankMin: 30,             // no moonlight from this long before mid-eclipse to after (at least all of totality)
  // ---- what's up
  // aurora 0.4: a certain aurora all of a moonless December night = the core on a moonless mid-August night, at
  // Death Valley or Barstow (before rarity; measured in the lab, 0.41-0.44)
  w: { base: 0.1, core: 1, arm: 0.4, jupiter: 0.02, saturn: 0.02, moon: 1, aurora: 0.4 },
  fullAlt: 20,                     // a target counts fully from this high; 0.2 at the horizon
  armRaDec: [86.40, 28.94],        // galactic anticenter (Taurus / Auriga), J2000: the winter Milky Way
  crescentFull: 0.10, crescentZero: 0.25, crescentMin: 30,   // lit fraction; minutes after rise / before set
  eclipseMI: 20, eclipseCoreMI: 100, eclipseCoreDeg: 20,
  auroraCamKp: 1.0,                // a camera catches aurora about this much lower in Kp than eyes
  auroraSpread: 0.6,               // Kp: softness of the threshold
  auroraGain: 2,                   // AP = min(cap, gain * camera chance) * rarity; its weight is w.aurora
  auroraCap: 1,
  rarityKp: 8, rarityMin: 0.2,     // rarity = (Kp a camera needs here) / rarityKp, kept within rarityMin..1
  freshHours: 3, freshTV: 2,
  bestHourMin: 60,                 // "best hour": the best stretch this long
  // ---- weather
  cloudZeroOctas: 6,               // 0.5 per eighth of cloud, nothing at this many eighths
  eyeCloudZero: 80,                // bright sights by eye (launches, passes, planets, eclipses): the clear share of the sky,
                                   //   nothing at this much cloud (%): a bright light shows through any gap
  eyeHighCloud: 0.5,               // ... and high-only cloud (thin cirrus, when the forecast splits the layers) counts this much
  rainPop: 70,                     // chance of rain (%) that zeroes the dew/fog factor
  dewLowC: 1, dewLowVal: 0.2,      // dew-point spread (°C) at or under which the dew factor is dewLowVal (damp, hazy air)
  dewFullC: 7,                     // ... ramping up to 1 at this spread
  dewColdC: 0, dewColdVal: 0.88,   // cold, dry air (dew point at or under dewColdC °C) holds too little water to haze the sky:
  dewWarmC: 6,                     //   the floor rises from dewLowVal (dew point dewWarmC and up) to dewColdVal; lens frost is advice
  dewWarnC: 5, dewHeavyC: 3,       // lens-dew warnings (spread, °C), on clear (cloud under dewWarnCloud %) calm nights
  dewWarnWind: 5, dewWarnCloud: 30,//   (wind under dewWarnWind mph): a lens facing the sky runs 2-5 °C below the air
  fogPatchy: 0.5,                  // "patchy fog"; "areas of fog" and worse are 0
  windCalm: 2, windSteady: 20, windZero: 60, windSteadyVal: 0.9,   // mph
  aodAirmass: 2,                   // haze factor: starlight let through at this airmass
  // ---- events
  // launches: distance factor x time factor. Time goes by how far the Sun is below the horizon at the pad 5 min after
  // T-0 (the plume is lit up to ~150 km at 12°, ~300 km at 17°): the twilight "jellyfish" is a lit plume over a dark
  // sky. 0.5 (daylight, 500+ mi) to 4.5 (within 100 mi, Sun 4-15° down)
  ev: { launchMi: [[100, 1.5], [250, 1.4], [500, 1.15], [750, 1]],
    launchSun: { day: 0.5, bright: 1.5, jelly: 3, night: 1.25 },
    launchSunDeg: [4, 15, 21],      // bright twilight below the first, full jellyfish to the second, tapering to night by the third
    iss: [2, 1], train: [4, 2], comet: 1, aurora: 10, shower: 1, showerDays: 2, eclipse: [1, 1, 3],   // pen >= 0.1, pen >= 0.9, total
    planet: 0.2,                   // Jupiter, Saturn: 10°+ up in the dark before local midnight
    coreEarly: 0.5, coreLate: 0.3, // the core in its dark, Moon-free stretch (the chart's red line): before / only after midnight
    nw2Floor: 0.2, auroraRarity: true },
  // gauges: merit as points per hour (the night's average and the best hour), sightings as points
  bands: [[0, "Meh"], [0.15, "Okay"], [0.4, "Fun"], [0.75, "Amazing"]],
  bandsMax: 1.2,
  evBands: [[0, "Normal"], [1.5, "Noteworthy"], [4, "Exceptional"]],
  evBandsMax: 6,
  // ---- highlight text
  text: { goodShare: 0.15, goodMin: 0.2, badShare: 0.15, darkSky: 0.75, fairSky: 0.5, smoky: 0.4, eventMin: 0.1,
    maxEvents: 3 },
};

export function withOverrides(over) {
  const merge = (a, b) => {
    if (!b || typeof b !== "object" || Array.isArray(b)) return b === undefined ? a : b;
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = a && typeof a[k] === "object" && !Array.isArray(a[k]) ? merge(a[k], v) : v;
    return out;
  };
  return merge(CFG, over || {});
}

export const VIEWS = ["Z", "N", "E", "S", "W"];
const CARD_AZ = { N: 0, E: 90, S: 180, W: 270 };

// ------------------------------------------------------------------ city light from the atlas
/** The points to look up in the atlas: here, then each compass direction's rings. */
export function lpPoints(lat, lon, cfg = CFG) {
  const pts = [[lat, lon]];
  for (const d of ["N", "E", "S", "W"]) {
    for (const [mi] of cfg.lpRings) {
      if (mi === 0) continue;
      const km = mi * MI_KM, az = CARD_AZ[d] * D2R;
      pts.push([lat + km / 111.2 * Math.cos(az), lon + km / 111.2 * Math.sin(az) / Math.max(0.05, Math.cos(lat * D2R))]);
    }
  }
  return pts;
}

/** Artificial / natural brightness for a zone: the middle (geometric) of the zone's range. */
export function lpiOf(z, table) {
  if (z == null) return null;
  const [lo, hi] = table[z].lpi;
  if (hi == null) return lo * 1.5;
  if (lo <= 0) return hi / 2;
  return Math.sqrt(lo * hi);
}

/** {zen, card: {N, E, S, W}, here: zone name, samples} from zonesAt(lpPoints()) */
export function lpFromZones(res, cfg = CFG) {
  const { zones, table } = res;
  const lpi = zones.map((z) => lpiOf(z, table));
  const zen = lpi[0] ?? 0.005;
  const card = {}, samples = { here: zones[0] == null ? "water" : table[zones[0]].name };
  let i = 1;
  for (const d of ["N", "E", "S", "W"]) {
    let s = 0, w = 0;
    const names = [];
    for (const [mi, wt] of cfg.lpRings) {
      const v = mi === 0 ? lpi[0] : lpi[i];
      const z = mi === 0 ? zones[0] : zones[i];
      if (mi !== 0) i++;
      names.push(`${mi}mi:${z == null ? "–" : table[z].name}`);
      if (v == null) continue;
      s += wt * v; w += wt;
    }
    card[d] = w ? s / w : zen;
    samples[d] = names.join(" ");
  }
  return { zen, card, samples };
}

// ------------------------------------------------------------------ sky brightness
const airmass = (zDeg) => 1 / Math.sqrt(1 - 0.96 * Math.sin(zDeg * D2R) ** 2);
function sepAltAz(a1, z1, a2, z2) {
  const c = Math.sin(a1 * D2R) * Math.sin(a2 * D2R) + Math.cos(a1 * D2R) * Math.cos(a2 * D2R) * Math.cos((z1 - z2) * D2R);
  return Math.acos(clamp(c, -1, 1)) * R2D;
}

function natural(alt, k) {
  const X = airmass(90 - alt);
  return 10 ** (-0.4 * k * (X - 1)) * X;
}

function moonSky(g, alt, az, cfg) {
  if (g.moonOff || g.moon.alt < g.moon.h0) return 0;
  const a = Math.abs(g.moonPA);
  const istar = 10 ** (-0.4 * (3.84 + 0.026 * a + 4e-9 * a ** 4));
  const rho = sepAltAz(Math.max(g.moon.alt, 0), g.moon.az, alt, az);
  const f = 10 ** 5.36 * (1.06 + Math.cos(rho * D2R) ** 2) + 10 ** (6.15 - rho / 40);
  const B = f * istar * 10 ** (-0.4 * g.k * airmass(90 - Math.max(g.moon.alt, 0))) * (1 - 10 ** (-0.4 * g.k * airmass(90 - alt)));
  return cfg.moonGain * B / cfg.natNL;
}

function twilightSky(g, alt, az, cfg) {
  const d = -g.sun.alt;
  if (d >= 18) return 0;
  const zen = 0.3 * (10 ** (0.33 * (18 - d)) - 1);
  const toward = (1 + Math.cos((az - g.sun.az) * D2R)) / 2;
  return cfg.twiGain * zen * (1 + (1 - Math.sin(alt * D2R)) * (0.5 + 4.5 * toward ** 3));
}

function cityRatio(lp, alt, az, cfg) {
  let s = 0, w = 0;
  for (const [d, a0] of Object.entries(CARD_AZ)) {
    const c = Math.max(0, Math.cos((az - a0) * D2R));
    s += c * lp.card[d]; w += c;
  }
  const horiz = w ? s / w : lp.zen;
  const f = clamp((alt - cfg.viewAlt) / (90 - cfg.viewAlt));
  return horiz * (1 - f) + lp.zen * f;
}

/** The parts of the sky's light at (alt, az), each in natural-zenith units: {nat, city, moon, twi} */
function skyParts(g, alt, az, lp, cfg) {
  const a = Math.max(alt, cfg.minAlt);
  const nat = natural(a, g.k);
  return { nat, city: cityRatio(lp, a, az, cfg) * nat, moon: moonSky(g, a, az, cfg), twi: twilightSky(g, a, az, cfg) };
}

export function darkness(p, cfg = CFG, ideal = {}) {
  const tot = p.nat + (ideal.lp ? 0 : p.city) + (ideal.moon ? 0 : p.moon) + p.twi;
  return (p.nat / tot) ** cfg.gamma;
}

/** A crescent's value (0..1) by its lit fraction: full up to crescentFull, none from crescentZero. */
export const crescentValue = (illum, cfg = CFG) =>
  (illum >= cfg.crescentZero ? 0 : illum <= cfg.crescentFull ? 1 : (cfg.crescentZero - illum) / (cfg.crescentZero - cfg.crescentFull));

/** For the night chart's orange crescent marks: the merit's crescent credit at t (near = within crescentMin of a
 * moonrise or moonset) times the zenith darkness from twilight and moonlight, with no city light and no weather. */
export function crescentCredit(t, lat, lon, near, cfg = CFG) {
  if (!near) return 0;
  const ph = A.moonPhase(t), moon = A.bodyAltAz("moon", t, lat, lon);
  const v = crescentValue(ph.illum, cfg);
  if (!v || moon.alt < moon.h0 - 0.5) return 0;
  const g = { sun: A.bodyAltAz("sun", t, lat, lon), moon, moonPA: ph.phase_angle, k: cfg.kClean + 1.086 * cfg.aodDefault };
  return v * darkness(skyParts(g, 90, 0, { zen: 0, card: { N: 0, E: 0, S: 0, W: 0 } }, cfg), cfg);
}

// ------------------------------------------------------------------ weather
function interp(ts, vs, t) {
  if (!ts || !vs || !ts.length || t < ts[0] - 1800 || t > ts[ts.length - 1] + 3600) return null;
  let i = 0;
  while (i < ts.length - 1 && ts[i + 1] <= t) i++;
  const a = vs[i], b = vs[i + 1];
  if (a == null) return b ?? null;
  if (b == null || i === ts.length - 1 || t <= ts[i]) return a;
  return a + (b - a) * (t - ts[i]) / (ts[i + 1] - ts[i]);
}
function atHour(ts, vs, t) {
  if (!ts || !vs || !ts.length || t < ts[0] || t > ts[ts.length - 1] + 3600) return null;
  let i = 0;
  while (i < ts.length - 1 && ts[i + 1] <= t) i++;
  return vs[i];
}

export function wxFactors(w, cfg = CFG) {
  const f = {};
  if (w.cloud == null) f.wxc = null;
  else { const o = Math.round(w.cloud / 12.5); f.wxc = o >= cfg.cloudZeroOctas ? 0 : 0.5 ** o; }
  // bright sights shine through thin high cloud: the part of the cloud that's high only counts less for them (only when
  // the forecast has the layers: w.hi, w.lomid)
  const thin = w.hi == null || w.cloud == null ? 0 : Math.min(w.cloud, Math.max(0, w.hi - (w.lomid ?? 0)));
  f.wxcEye = w.cloud == null ? null : clamp(1 - (w.cloud - (1 - cfg.eyeHighCloud) * thin) / cfg.eyeCloudZero);
  f.wxd = w.aod == null ? null : 10 ** (-0.4 * 1.086 * w.aod * cfg.aodAirmass);
  // rain / fog only (what the events score uses: dew on a lens doesn't matter to eyes)
  const rain = w.pop != null && w.pop >= cfg.rainPop ? 0 : 1;
  const fog = w.fog === 2 ? 0 : w.fog === 1 ? cfg.fogPatchy : 1;
  f.wxr = w.pop == null && w.fog == null ? null : Math.min(rain, fog);
  // dew / fog / rain (the merit score): damp air also hazes the sky, so never quite 0 without fog or rain
  const spread = w.temp != null && w.dew != null ? w.temp - w.dew : null;
  const low = cfg.dewLowVal + (cfg.dewColdVal - cfg.dewLowVal) * clamp((cfg.dewWarmC - w.dew) / (cfg.dewWarmC - cfg.dewColdC));
  const sp = spread == null ? null
    : low + (1 - low) * clamp((spread - cfg.dewLowC) / (cfg.dewFullC - cfg.dewLowC));
  f.wxp = sp == null ? f.wxr : Math.min(sp, one(f.wxr));
  const mph = (x) => (x == null ? null : x * 0.621371);
  const ws = mph(w.wind), gs = mph(w.gust);
  const g = gs != null && ws != null ? Math.max(gs, ws) : gs ?? ws;
  f.wxw = g == null ? null : g < cfg.windCalm ? 1 : g < cfg.windSteady ? cfg.windSteadyVal
    : cfg.windSteadyVal * clamp((cfg.windZero - g) / (cfg.windZero - cfg.windSteady));
  return f;
}
function one(x) { return x == null ? 1 : x; }

// ------------------------------------------------------------------ the night
/** Successive nights from `now` (the one in progress, or the coming one by day). */
export function nights(SKY, lat, lon, now, zone, n = CFG.nights) {
  const out = [];
  let t = now;
  for (let k = 0; k < n; k++) {
    const nt = SKY.night(lat, lon, t, zone);
    if (!nt) break;
    out.push(nt);
    t = nt.end + 3600;
  }
  return out;
}

function lunarEclipses(t0, t1) {
  return A.eclipses(t0 - 86400, t1 + 86400).filter((e) => e.kind === "lunar");
}

/** Everything for one night, at cfg.stepMin steps. o: {lat, lon, night, lp, wx, air, kp, kpNeed, cfg} */
export function computeNight(o) {
  const cfg = o.cfg || CFG;
  const { lat, lon, night, lp } = o;
  const step = cfg.stepMin * 60;
  const n = Math.ceil((night.end - night.start) / step);
  const eclipses = lunarEclipses(night.start, night.end);
  const blanks = eclipses.filter((e) => e.type === "total").map((e) => {
    const pad = cfg.eclipseBlankMin * 60, half = e.semi_tot * 60;
    return [e.t_max - Math.max(pad, half), e.t_max + Math.max(pad, half)];
  });
  const totality = eclipses.filter((e) => e.type === "total").map((e) => [e.t_max - e.semi_tot * 60, e.t_max + e.semi_tot * 60]);
  const moonEv = A.crossings("moon", night.start - 3600, night.end + 3600, lat, lon, null, 300);
  const rises = moonEv.filter((e) => e[1] > 0).map((e) => e[0]), sets = moonEv.filter((e) => e[1] < 0).map((e) => e[0]);
  const fresh = (night.ast_eve ?? night.nau_eve ?? night.sunset).t + cfg.freshHours * 3600;
  const pole = (o.kpNeed?.mag_lat ?? lat) >= 0 ? "N" : "S";
  const needEye = o.kpNeed?.need ?? 9, needCam = needEye - cfg.auroraCamKp;
  const rarity = clamp(needCam / cfg.rarityKp, cfg.rarityMin, 1);
  const chance = (kp, need) => 1 / (1 + Math.exp(-(kp - need) / cfg.auroraSpread));
  const steps = [];
  for (let k = 0; k < n; k++) {
    const ta = night.start + k * step, tb = Math.min(night.end, ta + step), t = 0.5 * (ta + tb);
    const jd = A.jdUtc(t);
    const sun = A.bodyAltAz("sun", t, lat, lon), moon = A.bodyAltAz("moon", t, lat, lon);
    const ph = A.moonPhase(t);
    const core = A.bodyAltAz("core", t, lat, lon);
    const [ara, adec] = A.fixedStar(cfg.armRaDec[0], cfg.armRaDec[1], jd);
    const [armAlt, armAz] = A.altaz(ara, adec, lat, lon, jd);
    const arm = { alt: armAlt, az: armAz, h0: A.H0_STAR };
    const jup = A.bodyAltAz("jupiter", t, lat, lon), sat = A.bodyAltAz("saturn", t, lat, lon);
    // weather at t
    const W = o.wx || {};
    const w = { cloud: interp(W.t, W.cloud, t), temp: interp(W.t, W.temp, t), dew: interp(W.t, W.dew, t),
      pop: interp(W.t, W.pop, t), wind: interp(W.t, W.wind, t), gust: interp(W.t, W.gust, t), fog: atHour(W.t, W.fog, t),
      aod: o.air ? interp(o.air.t, o.air.aod, t) : null,
      hi: W.hi ? interp(W.t, W.hi, t) : null, lomid: W.lomid ? interp(W.t, W.lomid, t) : null };
    const f = wxFactors(w, cfg);
    const k_ = cfg.kClean + 1.086 * (w.aod ?? cfg.aodDefault);
    const g = { sun, moon, moonPA: ph.phase_angle, k: k_, moonOff: blanks.some(([a, b]) => t >= a && t <= b) };
    const parts = {};
    for (const v of VIEWS) parts[v] = v === "Z" ? skyParts(g, 90, 0, lp, cfg) : skyParts(g, cfg.viewAlt, CARD_AZ[v], lp, cfg);
    parts.core = skyParts(g, core.alt, core.az, lp, cfg);
    parts.arm = skyParts(g, arm.alt, arm.az, lp, cfg);
    // what's up
    const ramp = (b) => (b.alt < b.h0 ? 0 : 0.2 + 0.8 * clamp(b.alt / cfg.fullAlt));
    let mi = 0, miWhy = "";
    if (ph.illum < cfg.crescentZero && moon.alt >= moon.h0 - 0.5) {
      const near = rises.some((r) => t >= r && t - r <= cfg.crescentMin * 60) || sets.some((s) => t <= s && s - t <= cfg.crescentMin * 60);
      if (near) { mi = crescentValue(ph.illum, cfg); miWhy = "crescent"; }
    }
    if (totality.some(([a, b]) => t >= a && t <= b) && moon.alt >= moon.h0) {
      const sep = sepAltAz(moon.alt, moon.az, core.alt, core.az);
      mi = sep <= cfg.eclipseCoreDeg ? cfg.eclipseCoreMI : cfg.eclipseMI;
      miWhy = sep <= cfg.eclipseCoreDeg ? "eclipse by the core" : "total eclipse";
    }
    let kp = null, ap = 0;
    const aur = { cam: 0, eye: 0 };
    if (o.kp?.rows?.length) {
      const row = o.kp.rows.find(([r]) => t >= r && t < r + 3 * 3600);
      if (row) {
        kp = row[1];
        aur.cam = chance(kp, needCam); aur.eye = chance(kp, needEye);
        ap = Math.min(cfg.auroraCap, cfg.auroraGain * aur.cam) * rarity;
      }
    }
    steps.push({ t, t0: ta, t1: tb, dt: (tb - ta) / 3600, tv: t < fresh ? cfg.freshTV : 1,
      sun_alt: sun.alt, moon_alt: moon.alt, moon_illum: ph.illum, k: k_, moon_off: g.moonOff,
      alt: { core: core.alt, arm: arm.alt, jupiter: jup.alt, saturn: sat.alt },
      vis: { base: 1, core: ramp(core), arm: ramp(arm), jupiter: ramp(jup), saturn: ramp(sat), moon: mi, aurora: ap },
      mi_why: miWhy, kp, aur, w, f, parts, pole });
  }
  const darkA = (night.ast_eve ?? night.nau_eve)?.t ?? night.start, darkB = (night.ast_morn ?? night.nau_morn)?.t ?? night.end;
  return { steps, eclipses, pole, fresh, kpNeed: o.kpNeed, rarity, needCam, needEye, darkA, darkB };
}

const ITEM_VIEW = { base: "Z", core: "core", arm: "arm", jupiter: "Z", saturn: "Z", moon: "Z", aurora: "pole" };
export const ITEMS = Object.keys(ITEM_VIEW);

/** Score the computed steps. ideal: {moon, lp, cloud, haze, dew, wind} = pretend that one is perfect. */
export function evaluate(res, now, cfg = CFG, ideal = {}) {
  let full = 0, remain = 0;
  let num = 0, den = 0, numL = 0, denL = 0;          // the dark hours' average (fresh hours count double, both sides)
  const perItem = Object.fromEntries(ITEMS.map((i) => [i, 0]));
  const series = [];
  for (const s of res.steps) {
    const wx = (ideal.cloud ? 1 : one(s.f.wxc)) * (ideal.haze ? 1 : one(s.f.wxd)) * (ideal.dew ? 1 : one(s.f.wxp))
      * (ideal.wind ? 1 : one(s.f.wxw));
    const dark = {};
    for (const v of [...VIEWS, "core", "arm"]) dark[v] = darkness(s.parts[v], cfg, ideal);
    dark.pole = dark[s.pole];
    let c = 0;
    const per = {};
    for (const i of ITEMS) {
      per[i] = s.tv * wx * cfg.w[i] * s.vis[i] * dark[ITEM_VIEW[i]];
      c += per[i];
    }
    const left = clamp((s.t1 - Math.max(now, s.t0)) / (s.t1 - s.t0));
    full += c * s.dt; remain += c * s.dt * left;
    if (s.t >= res.darkA && s.t <= res.darkB) {
      num += c * s.dt; den += s.tv * s.dt;
      numL += c * s.dt * left; denL += s.tv * s.dt * left;
    }
    for (const i of ITEMS) perItem[i] += per[i] * s.dt;
    series.push({ wx, dark, per, c, sky: c / s.tv });
  }
  // avg: points per dark hour, on the same scale as the best hour (the fresh-hours weight is in both the points and
  // the hours, so it only leans the average toward the early hours and doesn't lift it above the best hour)
  return { full, remain, avg: den ? num / den : 0, avgLeft: denL ? numL / denL : 0, darkHours: den ? (res.darkB - res.darkA) / 3600 : 0,
    perItem, series, best: bestWindow(res.steps, series, cfg.bestHourMin * 60, -Infinity),
    bestLeft: bestWindow(res.steps, series, cfg.bestHourMin * 60, now) };
}

/** The best stretch of `win` seconds starting at or after `from`, by points without the fresh-hours weight (it's about
 *  how good the sky gets, not how awake you are): {pts (per hour), t0, t1} or null */
function bestWindow(steps, series, win, from) {
  let best = null;
  for (let a = 0; a < steps.length; a++) {
    if (steps[a].t0 < from - 1) continue;
    let pts = 0, k = a;
    while (k < steps.length && steps[k].t1 <= steps[a].t0 + win + 1) { pts += series[k].sky * steps[k].dt; k++; }
    if (k === a || steps[k - 1].t1 - steps[a].t0 < win - 1) break;
    const rate = pts / (win / 3600);
    if (!best || rate > best.pts) best = { pts: rate, t0: steps[a].t0, t1: steps[k - 1].t1 };
  }
  return best;
}

export const PROBLEMS = ["moon", "lp", "cloud", "haze", "dew", "wind"];

/** What each problem costs on its own: merit with everything perfect, minus merit with everything perfect except that
 *  one. (Taking one problem away at a time says nothing when two of them are zero at once: rain AND cloud.)
 *  {perfect, cost: {moon, lp, cloud, haze, dew, wind}} */
export function losses(res, now, cfg = CFG) {
  const all = Object.fromEntries(PROBLEMS.map((k) => [k, true]));
  const perfect = evaluate(res, now, cfg, all).full;
  const cost = {};
  for (const k of PROBLEMS) cost[k] = perfect - evaluate(res, now, cfg, { ...all, [k]: false }).full;
  return { perfect, cost };
}

export function bandLabel(v, bands) {
  let lab = bands[0][1];
  for (const [x, l] of bands) if (v >= x) lab = l;
  return lab;
}

// ------------------------------------------------------------------ one-off events
/** evs: [{kind: launch|iss|train|comet, t?, dist_mi?, pad_lat?, pad_lon?, name}] (eclipses, showers and aurora are worked out here). */
export function scoreEvents(o, res, ev, night, evs, now) {
  const cfg = o.cfg || CFG;
  const { lat, lon } = o;
  const st = res.steps;
  const at = (t) => {
    let best = 0;
    st.forEach((s, k) => { if (Math.abs(s.t - t) < Math.abs(st[best].t - t)) best = k; });
    return best;
  };
  // weather for eyes: cloud, haze, rain / fog (no dew: that's a lens problem); NW2 adds wind and a darkness floor
  const wx3 = (k) => one(st[k].f.wxc) * one(st[k].f.wxd) * one(st[k].f.wxr);
  const wxB = (k) => one(st[k].f.wxcEye ?? st[k].f.wxc) * one(st[k].f.wxd) * one(st[k].f.wxr);   // bright sights
  const nw2 = (k, view) => Math.max(ev.series[k].dark[view], cfg.ev.nw2Floor) * wx3(k) * one(st[k].f.wxw);
  const three = [(night.ast_eve ?? night.nau_eve)?.t ?? night.start + 3600, 0.5 * (night.start + night.end),
    (night.ast_morn ?? night.nau_morn)?.t ?? night.end - 3600];
  const avg3 = (fn, onlyLeft) => {
    const ts = three.filter((t) => !onlyLeft || t >= now);
    return ts.length ? ts.reduce((s, t) => s + fn(at(t), t), 0) / three.length * (onlyLeft ? three.length / ts.length : 1) : 0;
  };
  const inNight = (t) => t >= night.start && t <= night.end;
  const items = [];
  const push = (kind, name, t, pts, factor, why, left) => items.push({ kind, name, t, pts, factor, score: pts * factor, why,
    left: left ?? (t == null || t >= now) });
  for (const e of evs || []) {
    if (e.kind === "launch") {
      if (!inNight(e.t)) continue;
      const d = cfg.ev.launchMi.find(([mi]) => e.dist_mi < mi);
      if (!d) continue;
      const plat = e.pad_lat ?? lat, plon = e.pad_lon ?? lon;
      const dep = -A.bodyAltAz("sun", e.t + 300, plat, plon).alt, LS = cfg.ev.launchSun, [d1, d2, d3] = cfg.ev.launchSunDeg;
      const tf = dep < 0 ? LS.day : dep < d1 ? LS.bright : dep <= d2 ? LS.jelly
        : dep < d3 ? LS.jelly + (LS.night - LS.jelly) * (dep - d2) / (d3 - d2) : LS.night;
      const look = dep < 0 ? "daylight" : dep < d1 ? "bright twilight" : dep <= d2 ? "jellyfish" : dep < d3 ? "part jellyfish" : "night";
      push("launch", e.name, e.t, d[1] * tf, wxB(at(e.t)),
        `${Math.round(e.dist_mi)} mi ×${d[1]}, ${dep < 0 ? "Sun up" : `Sun ${dep.toFixed(0)}° down`} at the pad (${look}) ×${+tf.toFixed(2)}`);
      Object.assign(items[items.length - 1], { jelly: look.endsWith("jellyfish") ? look : null, dist_mi: e.dist_mi });
    } else if (e.kind === "iss" || e.kind === "train") {
      if (!inNight(e.t)) continue;
      const dusk = e.t < 0.5 * (night.start + night.end);
      push(e.kind, e.name, e.t, cfg.ev[e.kind][dusk ? 0 : 1], wxB(at(e.t)), dusk ? "dusk" : "dawn");
    } else if (e.kind === "comet") {
      const full = avg3((k) => nw2(k, "Z"));
      push("comet", e.name, null, cfg.ev.comet, full, "dusk / midnight / dawn", avg3((k) => nw2(k, "Z"), true) > 0);
    }
  }
  // aurora: 10 x the chance of seeing it by eye (x rarity), at dusk / midnight / dawn
  {
    const rar = cfg.ev.auroraRarity ? res.rarity : 1;
    const chance = (k) => st[k].aur.eye * rar;
    const sc = avg3((k) => cfg.ev.aurora * chance(k) * nw2(k, "pole"));
    if (sc > 0.005) {
      const mx = Math.max(...three.map((t) => chance(at(t))));
      const eye = Math.max(...three.map((t) => st[at(t)].aur.eye));
      items.push({ kind: "aurora", name: "Aurora", t: null, pts: cfg.ev.aurora * mx, factor: sc / (cfg.ev.aurora * mx || 1), score: sc,
        why: `chance by eye up to ${Math.round(eye * 100)}%${rar < 1 ? `, × rarity ${rar.toFixed(2)}` : ""}`, left: avg3((k) => chance(k), true) > 0,
        remain: avg3((k) => cfg.ev.aurora * chance(k) * nw2(k, "pole"), true) });
    }
  }
  // meteor showers: full points on the night nearest the peak, tapering to none cfg.ev.showerDays either side
  const mid = 0.5 * (night.start + night.end);
  for (const [name, sl] of A.SHOWERS) {
    const peak = A.sunLongitudeTime(sl, mid);
    const days = Math.abs(peak - mid) / 86400, pts = cfg.ev.shower * (1 - days / cfg.ev.showerDays);
    if (pts <= 0.01) continue;
    const sc = avg3((k) => nw2(k, "Z")), off = Math.round(days);
    items.push({ kind: "shower", name: `${name} meteor shower`, t: peak, pts, factor: sc, score: pts * sc,
      why: off ? `peak ${off} night${off > 1 ? "s" : ""} ${peak < mid ? "ago" : "away"}` : "peak tonight",
      left: three.some((t) => t >= now), remain: pts * avg3((k) => nw2(k, "Z"), true), peakNight: !off });
  }
  // Jupiter and Saturn 10°+ up in the dark (Sun 12°+ down) before local midnight
  const midnight = o.zone ? Z.localMidnight(night.start, o.zone, 1) : mid;
  for (const [p, name] of [["jupiter", "Jupiter"], ["saturn", "Saturn"]]) {
    const ks = st.map((s, k) => (s.sun_alt < -12 && s.t < midnight && s.alt[p] > 10 ? k : -1)).filter((k) => k >= 0);
    if (!ks.length) continue;
    push("planet", name, st[ks[0]].t, cfg.ev.planet, wxB(ks[0]), "up before midnight", st[ks[ks.length - 1]].t1 >= now);
  }
  // the core in its dark, Moon-free stretch (the chart's red line): more if some of it is before midnight
  const coreRuns = (night.rows || []).find((r) => r.id === "core")?.dark || [];
  if (coreRuns.length) {
    const early = coreRuns.filter(([a]) => a < midnight);
    const [a, b] = early.length ? early[0] : coreRuns[0];
    const tm = early.length ? 0.5 * (a + Math.min(b, midnight)) : 0.5 * (a + b);
    push("core", "Milky Way core", a, early.length ? cfg.ev.coreEarly : cfg.ev.coreLate, wx3(at(tm)),
      early.length ? "dark, Moon-free, before midnight" : "dark, Moon-free, after midnight", coreRuns[coreRuns.length - 1][1] >= now);
  }
  // lunar eclipses: +1 penumbral >= 0.1, +1 penumbral >= 0.9, +3 total; seen if the Moon is up at either end of the phase
  for (const e of res.eclipses) {
    const up = (t) => inNight(t) && (() => { const b = A.bodyAltAz("moon", t, lat, lon); return b.alt > b.h0; })();
    const p1 = e.t_max - e.semi_pen * 60, p4 = e.t_max + e.semi_pen * 60;
    const u2 = e.t_max - e.semi_tot * 60, u3 = e.t_max + e.semi_tot * 60;
    const visPen = up(p1) || up(p4), visTot = e.type === "total" && (up(u2) || up(u3));
    const E = cfg.ev.eclipse;
    const pts = (visPen && e.pen_mag >= 0.1 ? E[0] : 0) + (visPen && e.pen_mag >= 0.9 ? E[1] : 0) + (visTot ? E[2] : 0);
    if (!pts) continue;
    const k = at(clamp(e.t_max, night.start, night.end));
    push("eclipse", `${e.type} lunar eclipse`, e.t_max, pts, wxB(k), `penumbral mag ${e.pen_mag.toFixed(2)}`, p4 >= now);
  }
  const total = items.reduce((s, i) => s + i.score, 0);
  const remaining = items.reduce((s, i) => s + (i.remain ?? (i.left ? i.score : 0)), 0);
  return { items, total, remaining };
}

// ------------------------------------------------------------------ highlight text
const COMPASS8 = { N: "north", E: "east", S: "south", W: "west" };
const cap1 = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Plain-language summary of a night: {headline, good[], bad[], advice[], events[]}. fmt(t) formats a clock time.
 *  o: computeNight's input; res, ev, loss, evs: computeNight, evaluate, losses, scoreEvents. */
export function highlights(o, res, ev, loss, evs, night, fmt) {
  const cfg = o.cfg || CFG, T = cfg.text;
  const st = res.steps, S = ev.series;
  const darkA = (night.ast_eve ?? night.nau_eve)?.t ?? night.start, darkB = (night.ast_morn ?? night.nau_morn)?.t ?? night.end;
  const inDark = st.map((s) => s.t >= darkA && s.t <= darkB);
  // "all night", "until 23:00", "after 02:00" or "23:00–02:00", for the longest run of the mask
  const when = (mask) => {
    let best = null;
    for (let i = 0; i < mask.length;) {
      if (!mask[i]) { i++; continue; }
      let j = i;
      while (j + 1 < mask.length && mask[j + 1]) j++;
      if (!best || j - i > best[1] - best[0]) best = [i, j];
      i = j + 1;
    }
    if (!best) return "";
    const a = st[best[0]].t0, b = st[best[1]].t1;
    const fromStart = a <= darkA + 900, toEnd = b >= darkB - 900;
    if (fromStart && toEnd) return "all night";
    if (fromStart) return `until ${fmt(b)}`;
    if (toEnd) return `after ${fmt(a)}`;
    return `${fmt(a)}–${fmt(b)}`;
  };
  const join = (...p) => p.filter(Boolean).join(" ");

  // ---- what's good
  const good = [];
  const total = ev.full;
  const darkVals = S.filter((_, k) => inDark[k]).map((s) => s.dark.Z);
  const avgDark = darkVals.length ? darkVals.reduce((a, b) => a + b) / darkVals.length : 0;
  const strong = (i) => total > 0 && ev.perItem[i] >= T.goodMin && ev.perItem[i] / total >= T.goodShare;
  // when a target is at its best: within half of its peak, leaving out the fresh-hours weight
  const peakRun = (i) => {
    const v = S.map((s, k) => s.per[i] / st[k].tv), mx = Math.max(...v);
    return v.map((x) => mx > 0 && x >= 0.5 * mx);
  };
  const tot = st.filter((s, k) => s.mi_why && s.mi_why !== "crescent" && S[k].per.moon > 0.05);
  if (tot.length) {
    good.push(`total lunar eclipse, totality ${fmt(tot[0].t0)}–${fmt(tot[tot.length - 1].t1)}`
      + (tot.some((s) => s.mi_why === "eclipse by the core") ? ", right by the Milky Way core!" : ""));
  }
  const targets = [["core", "Milky Way core"], ["arm", "winter Milky Way high"], ["aurora", `aurora possible low to the ${COMPASS8[res.pole]}`]]
    .filter(([i]) => strong(i)).sort((a, b) => ev.perItem[b[0]] - ev.perItem[a[0]]);
  const VIEW = { core: "core", arm: "arm", aurora: "pole" };
  for (const [i, words] of targets) {
    const run = peakRun(i);
    const d = S.filter((_, k) => run[k]).map((s) => s.dark[VIEW[i]]);
    const washed = d.length && d.reduce((a, b) => a + b) / d.length < T.fairSky;
    good.push(join(words, when(run)) + (washed ? " (washed out)" : ""));
  }
  const cres = st.findIndex((s, k) => s.mi_why === "crescent" && S[k].per.moon > 0.01);
  if (cres >= 0) good.push(`thin crescent Moon low around ${fmt(st[cres].t)}: soft light on the landscape`);
  const skyWord = avgDark >= T.darkSky ? "dark skies" : avgDark >= T.fairSky ? "fairly dark skies" : "";

  // ---- what costs points (each problem's cost on its own, as a share of a perfect night)
  const bad = [], advice = [];
  const ranked = PROBLEMS.map((k) => [k, loss.cost[k] / (loss.perfect || 1)])
    .filter(([, sh]) => loss.perfect > 0.05 && sh >= T.badShare).sort((a, b) => b[1] - a[1]);
  const darkWhen = (fn) => when(st.map((s, i) => inDark[i] && fn(s)));
  for (const [k, sh] of ranked) {
    if (k === "cloud") {
      const cl = st.filter((s, i) => inDark[i] && s.w.cloud != null).map((s) => s.w.cloud);
      const avg = cl.length ? cl.reduce((a, b) => a + b) / cl.length : 0;
      const run = darkWhen((s) => (s.w.cloud ?? 0) >= 20);
      // mostly high (the forecast's high cloud covers most of it, with little low or mid): say cirrus
      const hs = st.filter((s, i) => inDark[i] && s.w.hi != null && (s.w.cloud ?? 0) >= 20);
      const high = hs.length && hs.filter((s) => s.w.hi - (s.w.lomid ?? 0) >= 0.6 * s.w.cloud).length >= 0.6 * hs.length;
      const word = avg >= 75 || (sh >= 0.6 && run !== "all night") ? "clouded out" : avg >= 40 ? "mostly cloudy" : "partly cloudy";
      bad.push(join(high ? (word === "clouded out" ? "clouded out by high cloud (cirrus)" : "thin high cloud (cirrus)") : word, run));
    }
    else if (k === "haze") bad.push(Math.max(...st.map((s) => s.w.aod ?? 0)) >= T.smoky ? "smoky or dusty skies" : "hazy skies");
    else if (k === "dew") {
      if (st.some((s, i) => inDark[i] && s.w.fog)) bad.push(join("fog likely", darkWhen((s) => !!s.w.fog)));
      else if (st.some((s, i) => inDark[i] && (s.w.pop ?? 0) >= cfg.rainPop)) bad.push(join("rain likely", darkWhen((s) => (s.w.pop ?? 0) >= cfg.rainPop)));
      else {
        const cold = st.filter((s, i) => inDark[i] && s.w.dew != null).every((s) => s.w.dew <= cfg.dewColdC);
        bad.push(join(cold ? "frost on lenses" : "damp, hazy air", darkWhen((s) => one(s.f.wxp) < (cold ? 0.95 : 0.6))));
      }
    } else if (k === "wind") {
      const g = Math.max(...st.map((s) => Math.max(s.w.wind ?? 0, s.w.gust ?? 0))) * 0.621371;
      bad.push(join(`windy, gusts to ${Math.round(g / 5) * 5} mph`, darkWhen((s) => one(s.f.wxw) < 0.7)));
    } else if (k === "moon") bad.push(join(sh >= 0.5 ? "too much moonlight" : "moonlight", darkWhen((s) => s.parts.Z.moon > 0.25)));
    else if (k === "lp") {
      const dirs = Object.entries(o.lp?.card || {}).sort((a, b) => b[1] - a[1]);
      const glow = dirs.length && dirs[0][1] > 0.3 && dirs[0][1] > 1.5 * Math.max(dirs[dirs.length - 1][1], 0.05)
        ? `, city glow to the ${COMPASS8[dirs[0][0]]}` : "";
      bad.push(`light pollution (zone ${o.lp?.samples?.here ?? "?"} here${glow})`);
    }
  }
  // dew on lenses: clear, calm, and the air within a few degrees of its dew point
  const still = (s) => (s.w.cloud ?? 0) < cfg.dewWarnCloud && Math.max(s.w.wind ?? 0, s.w.gust ?? 0) * 0.621371 < cfg.dewWarnWind;
  const spread = (s) => (s.w.temp != null && s.w.dew != null ? s.w.temp - s.w.dew : Infinity);
  const heavy = st.findIndex((s, i) => inDark[i] && still(s) && spread(s) < cfg.dewHeavyC);
  const damp = st.findIndex((s, i) => inDark[i] && still(s) && spread(s) < cfg.dewWarnC);
  const wet = (s) => (s.w.dew != null && s.w.dew <= cfg.dewColdC ? "frost" : "dew");
  if (heavy >= 0) advice.push(`heavy ${wet(st[heavy])} from ${fmt(st[heavy].t)}: lenses will ${wet(st[heavy]) === "frost" ? "ice" : "fog"} over within minutes`);
  else if (damp >= 0) advice.push(`${wet(st[damp])} on lenses likely after ${fmt(st[damp].t)}`);

  // ---- events (seen by eye)
  const evText = (e) => {
    switch (e.kind) {
      case "launch": return `launch at ${fmt(e.t)}, ${Math.round(e.dist_mi)} mi away${e.jelly === "jellyfish" ? ", in the twilight 'jellyfish' window" : e.jelly ? ", late in the 'jellyfish' window (the high plume lit)" : ""}`;
      case "iss": return `ISS pass at ${fmt(e.t)}`;
      case "train": return `Starlink train at ${fmt(e.t)}`;
      case "comet": return e.name.replace(/^Comet /, "comet ");
      case "aurora": return `aurora possible by eye, low to the ${COMPASS8[res.pole]}`;
      case "shower": return e.peakNight ? `${e.name} peak` : `${e.name} (${e.why})`;
      case "eclipse": return `${e.name} at ${fmt(e.t)}`;
      default: return e.name;
    }
  };
  // planets and the core add to the sightings score but are already in the merit text
  const events = evs.items.filter((e) => e.score >= T.eventMin && e.kind !== "planet" && e.kind !== "core").sort((a, b) => b.score - a.score).slice(0, T.maxEvents)
    .map(evText);

  // ---- headline: the best thing, then the worst
  const darkOk = skyWord && !ranked.some(([k]) => k === "moon" || k === "lp");
  let lead = good[0] || "";
  if (darkOk) lead = lead ? `${skyWord}, ${lead}` : `${skyWord}, nothing special up`;
  const worst = [bad[0], ranked[1]?.[1] >= 0.3 ? bad[1] : null].filter(Boolean).join(", ");
  const headline = cap1([lead, worst].filter(Boolean).join(" · ")) || "Nothing special up";
  return { headline, good: darkOk ? [skyWord, ...good] : good, bad, advice, events };
}
