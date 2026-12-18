// Satellites: SGP4 (near-Earth branch only, which covers the ISS and Starlink), look angles, and whether a
// satellite is in sunlight. A JavaScript port of the original Python sgp4lite.py, which follows Vallado et al.,
// "Revisiting Spacetrack Report #3" (AIAA 2006-6753), WGS-72 constants, opsmode 'i'. Times are Unix seconds,
// positions km in the TEME frame. Deep-space orbits (period >= 225 min) are refused: nothing here needs them.
import * as A from "./astrocalc.js";

const MU = 398600.8, RE = 6378.135;
const XKE = 60.0 / Math.sqrt(RE ** 3 / MU);
const J2 = 0.001082616, J3 = -0.00000253881, J4 = -0.00000165597, J3OJ2 = J3 / J2;
const TWOPI = 2 * Math.PI, X2O3 = 2 / 3;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const mod = (a, b) => ((a % b) + b) % b;

/** CelesTrak OMM epoch ('2026-12-07T12:28:30.000288', UTC) -> Unix seconds. */
export function parseEpoch(s) {
  const m = /^(\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+(?:\.\d*)?)/.exec(s);
  if (!m) throw new Error(`bad epoch ${s}`);
  return Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 1000 + parseFloat(m[6]);
}

export class Sat {
  /** One element set (CelesTrak OMM JSON field names). */
  constructor(omm) {
    this.name = omm.OBJECT_NAME || "";
    this.intdes = omm.OBJECT_ID || "";
    this.epoch = typeof omm.EPOCH === "string" ? parseEpoch(omm.EPOCH) : +omm.EPOCH;
    const noKozai = +omm.MEAN_MOTION * TWOPI / 1440;
    const req = ["MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE", "ARG_OF_PERICENTER", "MEAN_ANOMALY"];
    for (const k of req) if (!Number.isFinite(+omm[k])) throw new Error(`missing ${k}`);
    this._init(noKozai, +omm.ECCENTRICITY, +omm.INCLINATION * D2R, +omm.RA_OF_ASC_NODE * D2R,
      +omm.ARG_OF_PERICENTER * D2R, +omm.MEAN_ANOMALY * D2R, +(omm.BSTAR ?? 0));
  }

  _init(noKozai, ecco, inclo, nodeo, argpo, mo, bstar) {
    const eccsq = ecco * ecco, omeosq = 1 - eccsq, rteosq = Math.sqrt(omeosq);
    const cosio = Math.cos(inclo), cosio2 = cosio * cosio;
    const ak = (XKE / noKozai) ** X2O3;
    const d1 = 0.75 * J2 * (3 * cosio2 - 1) / (rteosq * omeosq);
    let del = d1 / (ak * ak);
    const adel = ak * (1 - del * del - del * (1 / 3 + 134 * del * del / 81));
    del = d1 / (adel * adel);
    const no = noKozai / (1 + del);
    if (TWOPI / no >= 225) throw new Error("deep-space orbit: not supported");
    const ao = (XKE / no) ** X2O3;
    const sinio = Math.sin(inclo), po = ao * omeosq;
    const con42 = 1 - 5 * cosio2, con41 = -con42 - cosio2 - cosio2;
    const posq = po * po, rp = ao * (1 - ecco);
    const isimp = rp < (220 / RE + 1);
    let sfour = 78 / RE + 1, qzms24 = ((120 - 78) / RE) ** 4;
    const perige = (rp - 1) * RE;
    if (perige < 156) {
      sfour = perige - 78;
      if (perige < 98) sfour = 20;
      qzms24 = ((120 - sfour) / RE) ** 4;
      sfour = sfour / RE + 1;
    }
    const pinvsq = 1 / posq, tsi = 1 / (ao - sfour), eta = ao * ecco * tsi, etasq = eta * eta, eeta = ecco * eta;
    const psisq = Math.abs(1 - etasq), coef = qzms24 * tsi ** 4, coef1 = coef / psisq ** 3.5;
    const cc2 = coef1 * no * (ao * (1 + 1.5 * etasq + eeta * (4 + etasq))
      + 0.375 * J2 * tsi / psisq * con41 * (8 + 3 * etasq * (8 + etasq)));
    const cc1 = bstar * cc2;
    const cc3 = ecco > 1e-4 ? -2 * coef * tsi * J3OJ2 * no * sinio / ecco : 0;
    const x1mth2 = 1 - cosio2;
    const cc4 = 2 * no * coef1 * ao * omeosq * (eta * (2 + 0.5 * etasq) + ecco * (0.5 + 2 * etasq)
      - J2 * tsi / (ao * psisq) * (-3 * con41 * (1 - 2 * eeta + etasq * (1.5 - 0.5 * eeta))
        + 0.75 * x1mth2 * (2 * etasq - eeta * (1 + etasq)) * Math.cos(2 * argpo)));
    const cc5 = 2 * coef1 * ao * omeosq * (1 + 2.75 * (etasq + eeta) + eeta * etasq);
    const cosio4 = cosio2 * cosio2;
    const temp1 = 1.5 * J2 * pinvsq * no, temp2 = 0.5 * temp1 * J2 * pinvsq, temp3 = -0.46875 * J4 * pinvsq * pinvsq * no;
    const mdot = no + 0.5 * temp1 * rteosq * con41 + 0.0625 * temp2 * rteosq * (13 - 78 * cosio2 + 137 * cosio4);
    const argpdot = -0.5 * temp1 * con42 + 0.0625 * temp2 * (7 - 114 * cosio2 + 395 * cosio4)
      + temp3 * (3 - 36 * cosio2 + 49 * cosio4);
    const xhdot1 = -temp1 * cosio;
    const nodedot = xhdot1 + (0.5 * temp2 * (4 - 19 * cosio2) + 2 * temp3 * (3 - 7 * cosio2)) * cosio;
    const omgcof = bstar * cc3 * Math.cos(argpo);
    const xmcof = ecco > 1e-4 ? -X2O3 * coef * bstar / eeta : 0;
    const nodecf = 3.5 * omeosq * xhdot1 * cc1, t2cof = 1.5 * cc1;
    const xlcof = -0.25 * J3OJ2 * sinio * (3 + 5 * cosio) / (Math.abs(cosio + 1) > 1.5e-12 ? 1 + cosio : 1.5e-12);
    const aycof = -0.5 * J3OJ2 * sinio;
    const delmo = (1 + eta * Math.cos(mo)) ** 3, sinmao = Math.sin(mo), x7thm1 = 7 * cosio2 - 1;
    let d2 = 0, d3 = 0, d4 = 0, t3cof = 0, t4cof = 0, t5cof = 0;
    if (!isimp) {
      const cc1sq = cc1 * cc1;
      d2 = 4 * ao * tsi * cc1sq;
      const temp = d2 * tsi * cc1 / 3;
      d3 = (17 * ao + sfour) * temp;
      d4 = 0.5 * temp * ao * tsi * (221 * ao + 31 * sfour) * cc1;
      t3cof = d2 + 2 * cc1sq;
      t4cof = 0.25 * (3 * d3 + cc1 * (12 * d2 + 10 * cc1sq));
      t5cof = 0.2 * (3 * d4 + 12 * cc1 * d3 + 6 * d2 * d2 + 15 * cc1sq * (2 * d2 + cc1sq));
    }
    Object.assign(this, { no, ecco, inclo, nodeo, argpo, mo, bstar, isimp, con41, x1mth2, x7thm1, cc1, cc4, cc5,
      mdot, argpdot, nodedot, omgcof, xmcof, nodecf, t2cof, xlcof, aycof, delmo, sinmao, eta, d2, d3, d4,
      t3cof, t4cof, t5cof, sinio, cosio });
  }

  altKm() { return (XKE / this.no) ** X2O3 * RE - RE; }

  /** TEME position [x, y, z] (km) at Unix time t. */
  teme(tUnix) {
    const s = this, t = (tUnix - s.epoch) / 60;
    const xmdf = s.mo + s.mdot * t, argpdf = s.argpo + s.argpdot * t, nodedf = s.nodeo + s.nodedot * t;
    let argpm = argpdf, mm = xmdf;
    const t2 = t * t;
    let nodem = nodedf + s.nodecf * t2;
    let tempa = 1 - s.cc1 * t, tempe = s.bstar * s.cc4 * t, templ = s.t2cof * t2;
    if (!s.isimp) {
      const delomg = s.omgcof * t;
      const delm = s.xmcof * ((1 + s.eta * Math.cos(xmdf)) ** 3 - s.delmo);
      const temp = delomg + delm;
      mm = xmdf + temp;
      argpm = argpdf - temp;
      const t3 = t2 * t, t4 = t3 * t;
      tempa = tempa - s.d2 * t2 - s.d3 * t3 - s.d4 * t4;
      tempe = tempe + s.bstar * s.cc5 * (Math.sin(mm) - s.sinmao);
      templ = templ + s.t3cof * t3 + t4 * (s.t4cof + t * s.t5cof);
    }
    const am = (XKE / s.no) ** X2O3 * tempa * tempa;
    const em = Math.max(s.ecco - tempe, 1e-6);
    mm = mm + s.no * templ;
    let xlm = mm + argpm + nodem;
    nodem = mod(nodem, TWOPI);
    argpm = mod(argpm, TWOPI);
    xlm = mod(xlm, TWOPI);
    mm = mod(xlm - argpm - nodem, TWOPI);

    const axnl = em * Math.cos(argpm);
    let temp = 1 / (am * (1 - em * em));
    const aynl = em * Math.sin(argpm) + temp * s.aycof;
    const xl = mm + argpm + nodem + temp * s.xlcof * axnl;
    const u = mod(xl - nodem, TWOPI);
    let eo1 = u;
    for (let k = 0; k < 10; k++) {                                  // Kepler, as Vallado (step limited to 0.95)
      const se = Math.sin(eo1), ce = Math.cos(eo1);
      const tem5 = (u - aynl * ce + axnl * se - eo1) / (1 - ce * axnl - se * aynl);
      eo1 += Math.min(0.95, Math.max(-0.95, tem5));
      if (Math.abs(tem5) < 1e-12) break;
    }
    const sineo1 = Math.sin(eo1), coseo1 = Math.cos(eo1);
    const ecose = axnl * coseo1 + aynl * sineo1, esine = axnl * sineo1 - aynl * coseo1;
    const el2 = axnl * axnl + aynl * aynl, pl = am * (1 - el2), rl = am * (1 - ecose);
    const betal = Math.sqrt(1 - el2);
    temp = esine / (1 + betal);
    const sinu = am / rl * (sineo1 - aynl - axnl * temp);
    const cosu = am / rl * (coseo1 - axnl + aynl * temp);
    let su = Math.atan2(sinu, cosu);
    const sin2u = (cosu + cosu) * sinu, cos2u = 1 - 2 * sinu * sinu;
    temp = 1 / pl;
    const temp1 = 0.5 * J2 * temp, temp2 = temp1 * temp;
    const mrt = rl * (1 - 1.5 * temp2 * betal * s.con41) + 0.5 * temp1 * s.x1mth2 * cos2u;
    su = su - 0.25 * temp2 * s.x7thm1 * sin2u;
    const xnode = nodem + 1.5 * temp2 * s.cosio * sin2u;
    const xinc = s.inclo + 1.5 * temp2 * s.cosio * s.sinio * cos2u;
    const sinsu = Math.sin(su), cossu = Math.cos(su), snod = Math.sin(xnode), cnod = Math.cos(xnode);
    const sini = Math.sin(xinc), cosi = Math.cos(xinc);
    const r = mrt * RE;
    return [r * (-snod * cosi * sinsu + cnod * cossu), r * (cnod * cosi * sinsu + snod * cossu), r * (sini * sinsu)];
  }
}

/** A circular orbit whose plane holds the pad at launch time t0, heading north (ascending) or south, with the payload
 *  downrangeKm along the track dtS after launch: what a fresh launch's payload is doing before elements exist. */
export function synthetic(name, t0, lat, lon, incDeg, altKm, ascending, downrangeKm = 0, dtS = 0, intdes = "") {
  const i = incDeg * D2R, phi = lat * D2R;
  const s = Math.max(-1, Math.min(1, Math.sin(phi) / Math.sin(i)));
  const u0 = ascending ? Math.asin(s) : Math.PI - Math.asin(s);
  const ra = (A.gmstDeg(A.jdUtc(t0)) + lon) * D2R;
  let node = ra - Math.atan2(Math.cos(i) * Math.sin(u0), Math.cos(u0));
  const a = RE + altKm;
  const u = u0 + downrangeKm / a;
  const n = Math.sqrt(MU / a ** 3) * 60;
  node += nodeRate(altKm, incDeg) * D2R * dtS / 86400;
  const sat = new Sat({ OBJECT_NAME: name, OBJECT_ID: intdes, EPOCH: t0 + dtS, MEAN_MOTION: n * 1440 / TWOPI,
    ECCENTRICITY: 0.0001, INCLINATION: incDeg, RA_OF_ASC_NODE: mod(node * R2D, 360), ARG_OF_PERICENTER: 0,
    MEAN_ANOMALY: mod(u * R2D, 360), BSTAR: 0 });
  return sat;
}

// ------------------------------------------------------------------ where it is, seen from here
const gmstRad = (t) => A.gmstDeg(A.jdUtc(t)) * D2R;

function observerEcef(lat, lon, hKm = 0) {
  const f = 1 / 298.257223563, a = 6378.137, e2 = f * (2 - f);
  const p = lat * D2R, l = lon * D2R;
  const n = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  return [(n + hKm) * Math.cos(p) * Math.cos(l), (n + hKm) * Math.cos(p) * Math.sin(l), (n * (1 - e2) + hKm) * Math.sin(p)];
}

/** [elevation deg, azimuth deg, range km] of TEME position r at Unix time t. */
export function look(r, t, lat, lon, o = observerEcef(lat, lon)) {
  const g = gmstRad(t), c = Math.cos(g), s = Math.sin(g);
  const x = c * r[0] + s * r[1], y = -s * r[0] + c * r[1], z = r[2];
  const dx = x - o[0], dy = y - o[1], dz = z - o[2];
  const p = lat * D2R, l = lon * D2R;
  const e = -Math.sin(l) * dx + Math.cos(l) * dy;
  const n = -Math.sin(p) * Math.cos(l) * dx - Math.sin(p) * Math.sin(l) * dy + Math.cos(p) * dz;
  const u = Math.cos(p) * Math.cos(l) * dx + Math.cos(p) * Math.sin(l) * dy + Math.sin(p) * dz;
  const rng = Math.hypot(e, n, u);
  return [Math.asin(u / rng) * R2D, mod(Math.atan2(e, n) * R2D, 360), rng];
}

function sunUnit(t) {
  const [ra, dec, dist] = A.sun(A.jdUtc(t));
  return [A.radecToXyz(ra, dec), dist * A.AU_KM];
}

/** Outside the Earth's shadow (a cylinder of the Earth's radius, as Heavens-Above-style predictions use)? */
export function sunlit(r, t, su = sunUnit(t)[0]) {
  const d = r[0] * su[0] + r[1] * su[1] + r[2] * su[2];
  const perp = Math.hypot(r[0] - d * su[0], r[1] - d * su[1], r[2] - d * su[2]);
  return d > 0 || perp > RE;
}

function phaseAngle(r, t, lat, lon) {
  const [su, sd] = sunUnit(t);
  const g = gmstRad(t), o = observerEcef(lat, lon);
  const obs = [Math.cos(g) * o[0] - Math.sin(g) * o[1], Math.sin(g) * o[0] + Math.cos(g) * o[1], o[2]];
  const ts = [su[0] * sd - r[0], su[1] * sd - r[1], su[2] * sd - r[2]];
  const to = [obs[0] - r[0], obs[1] - r[1], obs[2] - r[2]];
  const c = (ts[0] * to[0] + ts[1] * to[1] + ts[2] * to[2]) / (Math.hypot(...ts) * Math.hypot(...to));
  return Math.acos(Math.min(1, Math.max(-1, c))) * R2D;
}

/** Diffuse sphere: stdMag at 1000 km, half lit (phase 90 deg). */
function magnitude(stdMag, rngKm, phaseDeg) {
  const b = phaseDeg * D2R;
  const f = (Math.sin(b) + (Math.PI - b) * Math.cos(b)) / Math.PI;
  return stdMag + 5 * Math.log10(rngKm / 1000) - 2.5 * Math.log10(Math.max(f, 1e-4) / (1 / Math.PI));
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export const compass = (az) => COMPASS[Math.floor(mod(az, 360) / 22.5 + 0.5) % 16];

// ------------------------------------------------------------------ passes
/** Sample times and the Sun's altitude at each, shared by many satellites. */
export function sampleGrid(t0, t1, step, lat, lon) {
  const ts = A.arange(t0, t1, step);
  const sunAlt = ts.map((t) => A.bodyAltAz("sun", t, lat, lon).alt);
  const sunU = ts.map((t) => sunUnit(t)[0]);
  return { ts, sunAlt, sunU };
}

/** Passes above minEl in the grid. Each has the geometric pass and, if any of it can be seen (satellite sunlit
 *  while the Sun here is below sunMax), vis = {t0, t1, az0, el0, az1, el1, max_t, max_el, max_az, rng, mag?,
 *  from_shadow, to_shadow}. */
export function passes(sat, lat, lon, grid, { minEl = 10, sunMax = A.H0_SUN, stdMag = null } = {}) {
  const { ts, sunAlt, sunU } = grid, n = ts.length;
  const o = observerEcef(lat, lon);
  const el = new Float64Array(n), az = new Float64Array(n), rng = new Float64Array(n);
  const lit = new Uint8Array(n), rs = new Array(n);
  for (let k = 0; k < n; k++) {
    const r = sat.teme(ts[k]);
    rs[k] = r;
    [el[k], az[k], rng[k]] = look(r, ts[k], lat, lon, o);
    lit[k] = sunlit(r, ts[k], sunU[k]) ? 1 : 0;
  }
  const out = [];
  let a = 0;
  while (a < n) {
    if (!(el[a] >= minEl)) { a++; continue; }
    let b = a;
    while (b < n && el[b] >= minEl) b++;                       // samples a .. b-1 are up
    let k = a;
    for (let q = a; q < b; q++) if (el[q] > el[k]) k = q;
    const p = { rise: ts[a], set: ts[b - 1], peak_t: ts[k], peak_el: el[k], peak_az: az[k], vis: null };
    const v = (q) => lit[q] && sunAlt[q] < sunMax;
    let i0 = -1, i1 = -1;
    for (let q = a; q < b; q++) if (v(q)) { if (i0 < 0) i0 = q; i1 = q; }
    if (i0 >= 0) {
      let j = -1;
      for (let q = i0; q <= i1; q++) if (v(q) && (j < 0 || el[q] > el[j])) j = q;
      const vis = { t0: ts[i0], t1: ts[i1], az0: az[i0], el0: el[i0], az1: az[i1], el1: el[i1], max_t: ts[j],
        max_el: el[j], max_az: az[j], rng: rng[j], from_shadow: i0 > a && !lit[i0 - 1],
        to_shadow: i1 < b - 1 && !lit[i1 + 1] };
      if (stdMag != null) vis.mag = magnitude(stdMag, rng[j], phaseAngle(rs[j], ts[j], lat, lon));
      p.vis = vis;
    }
    out.push(p);
    a = b;
  }
  return out;
}

/** Argument of latitude (deg, from the ascending node, in the satellite's own plane) at time t. */
export function argLat(sat, t) {
  const r = sat.teme(t);
  const si = Math.sin(sat.inclo), ci = Math.cos(sat.inclo), sn = Math.sin(sat.nodeo), cn = Math.cos(sat.nodeo);
  const n = [si * sn, -si * cn, ci], node = [cn, sn, 0];
  const cr = [node[1] * r[2] - node[2] * r[1], node[2] * r[0] - node[0] * r[2], node[0] * r[1] - node[1] * r[0]];
  const y = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2], x = node[0] * r[0] + node[1] * r[1] + node[2] * r[2];
  return mod(Math.atan2(y, x) * R2D, 360);
}

/** J2 regression of the ascending node, deg / day, for a circular orbit. */
export function nodeRate(altKm, incDeg) {
  const a = RE + altKm, n = Math.sqrt(MU / a ** 3);
  return -1.5 * n * J2 * (RE / a) ** 2 * Math.cos(incDeg * D2R) * R2D * 86400;
}
