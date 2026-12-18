// Offline astronomy: Sun, Moon, planets, the galactic core, rise / set, twilight, eclipses, meteor-shower dates.
// A JavaScript port of the original Python astrocalc.py (same formulas, same constants), checked against it by test/compare.html.
//
//   Sun        Meeus, Astronomical Algorithms (2nd ed.), ch. 25 (low accuracy, ~0.01 deg)
//   Moon       Meeus ch. 47 (ELP-2000/82 truncated: ~10" in longitude, ~4" in latitude)
//   Planets    Standish, "Keplerian Elements for Approximate Positions of the Major Planets" (JPL), table 1,
//              valid 1800-2050
//   Precession Meeus ch. 21; nutation: Meeus ch. 22's short series
//   Eclipses   Meeus ch. 54 for the list; local solar circumstances by stepping the topocentric Sun and Moon
//   Delta T    69.2 s near now; Espenak & Meeus polynomials outside 2015-2040
// Times are Unix seconds (UTC) at the API, Julian days inside. Angles in degrees unless named *_rad.

export const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const AU_KM = 149597870.7;
export const EARTH_R_KM = 6378.14;
const C_AU_PER_DAY = 173.1446327;
export const CORE_RA_DEG = (17 + 45 / 60 + 40 / 3600) * 15;   // Sgr A* region, J2000
export const CORE_DEC_DEG = -29.0;
export const ARM_RA_DEG = 86.40, ARM_DEC_DEG = 28.94;           // galactic anticenter (Taurus / Auriga): the winter Milky Way
export const H0_SUN = -0.8333;                                 // upper limb + standard refraction
export const H0_STAR = -0.5667;                                // refraction only (planets, the core)
const MOON_K = 0.272481;                                       // Moon radius / Earth equatorial radius

const mod = (a, b) => ((a % b) + b) % b;
const sin = Math.sin, cos = Math.cos;

// ------------------------------------------------------------------ time
export const jdUtc = (t) => t / 86400 + 2440587.5;
export const unixJd = (jd) => (jd - 2440587.5) * 86400;

export function deltaT(year) {
  if (year >= 2015 && year <= 2040) return 69.2;
  const t = year - 2000;
  if (year >= 2005 && year <= 2050) return 62.92 + 0.32217 * t + 0.005589 * t * t;
  if (year > 2050 && year <= 2150) return -20 + 32 * ((year - 1820) / 100) ** 2 - 0.5628 * (2150 - year);
  if (year >= 1986 && year < 2005) {
    return 63.86 + 0.3345 * t - 0.060374 * t ** 2 + 0.0017275 * t ** 3 + 0.000651814 * t ** 4 + 0.00002373599 * t ** 5;
  }
  const u = (year - 1820) / 100;
  return -20 + 32 * u * u;
}

export const jde = (jd) => jd + deltaT(2000 + (jd - 2451545.0) / 365.25) / 86400;

export function gmstDeg(jd) {
  const d = jd - 2451545.0, t = d / 36525;
  return mod(280.46061837 + 360.98564736629 * d + 0.000387933 * t * t - t ** 3 / 38710000, 360);
}

// ------------------------------------------------------------------ frames
function nutation(T) {
  const om = (125.04452 - 1934.136261 * T) * D2R;
  const ls = (280.4665 + 36000.7698 * T) * D2R;
  const lm = (218.3165 + 481267.8813 * T) * D2R;
  const dpsi = (-17.20 * sin(om) - 1.32 * sin(2 * ls) - 0.23 * sin(2 * lm) + 0.21 * sin(2 * om)) / 3600;
  const deps = (9.20 * cos(om) + 0.57 * cos(2 * ls) + 0.10 * cos(2 * lm) - 0.09 * cos(2 * om)) / 3600;
  return [dpsi, deps];
}

const obliquity = (T) => 23.43929111 - (46.8150 * T + 0.00059 * T * T - 0.001813 * T ** 3) / 3600;

export function precessionMatrix(T) {
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) / 3600 * D2R;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) / 3600 * D2R;
  const th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) / 3600 * D2R;
  const cz = cos(zeta), sz = sin(zeta), cZ = cos(z), sZ = sin(z), ct = cos(th), st = sin(th);
  return [
    [cZ * ct * cz - sZ * sz, -cZ * ct * sz - sZ * cz, -cZ * st],
    [sZ * ct * cz + cZ * sz, -sZ * ct * sz + cZ * cz, -sZ * st],
    [st * cz, -st * sz, ct],
  ];
}
const mulMV = (P, v) => [0, 1, 2].map((i) => P[i][0] * v[0] + P[i][1] * v[1] + P[i][2] * v[2]);

function eclToEqu(lon, lat, eps) {
  const l = lon * D2R, b = lat * D2R, e = eps * D2R;
  const ra = Math.atan2(sin(l) * cos(e) - Math.tan(b) * sin(e), cos(l));
  const dec = Math.asin(sin(b) * cos(e) + cos(b) * sin(e) * sin(l));
  return [mod(ra * R2D, 360), dec * R2D];
}

export function radecToXyz(ra, dec, dist = 1) {
  const a = ra * D2R, d = dec * D2R;
  return [dist * cos(d) * cos(a), dist * cos(d) * sin(a), dist * sin(d)];
}

export function xyzToRadec(v) {
  const [x, y, z] = v, r = Math.hypot(x, y, z);
  return [mod(Math.atan2(y, x) * R2D, 360), Math.asin(z / r) * R2D, r];
}

// ------------------------------------------------------------------ Sun (Meeus ch. 25)
/** Apparent geocentric Sun of date: [ra, dec, dist_au, lon_app]; jd in UT. */
export function sun(jd) {
  const T = (jde(jd) - 2451545.0) / 36525;
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * D2R;
  const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
  const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * sin(M) + (0.019993 - 0.000101 * T) * sin(2 * M)
    + 0.000289 * sin(3 * M);
  const trueLon = L0 + C;
  const nu = M + C * D2R;
  const R = 1.000001018 * (1 - e * e) / (1 + e * cos(nu));
  const om = (125.04 - 1934.136 * T) * D2R;
  const lam = trueLon - 0.00569 - 0.00478 * sin(om);
  const eps = obliquity(T) + 0.00256 * cos(om);
  const [ra, dec] = eclToEqu(lam, 0, eps);
  return [ra, dec, R, mod(lam, 360)];
}

// ------------------------------------------------------------------ Moon (Meeus ch. 47)
// D, M, M', F, sum_l (1e-6 deg), sum_r (1e-3 km)
const MOON_LR = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968],
  [0, 0, 2, 0, 213618, -569925], [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138], [2, 0, 1, 0, 53322, -170733],
  [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0],
  [0, 0, 1, -2, 10980, 79661], [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208], [2, 1, 0, 0, -6766, 30824],
  [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445], [4, 0, 0, 0, 3861, -11650], [2, 0, -3, 0, 3665, 14403],
  [0, 1, -2, 0, -2689, -7003], [2, 0, -1, 2, -2602, 0], [2, -1, -2, 0, 2390, 10056],
  [1, 0, 1, 0, -2348, 6322], [2, -2, 0, 0, 2236, -9884], [0, 1, 2, 0, -2120, 5751],
  [0, 2, 0, 0, -2069, 0], [2, -2, -1, 0, 2048, -4950], [2, 0, 1, -2, -1773, 4130],
  [2, 0, 0, 2, -1595, 0], [4, -1, -1, 0, 1215, -3958], [0, 0, 2, 2, -1110, 0],
  [3, 0, -1, 0, -892, 3258], [2, 1, 1, 0, -810, 2616], [4, -1, -2, 0, 759, -1897],
  [0, 2, -1, 0, -713, -2117], [2, 2, -1, 0, -700, 2354], [2, 1, -2, 0, 691, 0],
  [2, -1, 0, -2, 596, 0], [4, 0, 1, 0, 549, -1423], [0, 0, 4, 0, 537, -1117],
  [4, -1, 0, 0, 520, -1571], [1, 0, -2, 0, -487, -1739], [2, 1, 0, -2, -399, 0],
  [0, 0, 2, -2, -381, -4421], [1, 1, 1, 0, 351, 0], [3, 0, -2, 0, -340, 0],
  [4, 0, -3, 0, 330, 0], [2, -1, 2, 0, 327, 0], [0, 2, 1, 0, -323, 1165],
  [1, 1, -1, 0, 299, 0], [2, 0, 3, 0, 294, 0], [2, 0, -1, -2, 0, 8752],
];
const MOON_B = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237],
  [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463], [2, -1, 0, 1, 2211],
  [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870], [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794],
  [0, 0, 0, 3, -1749], [0, 1, -1, 1, -1565], [1, 0, 0, 1, -1491], [0, 1, 1, 1, -1475],
  [0, 1, 1, -1, -1410], [0, 1, 0, -1, -1344], [1, 0, 0, -1, -1335], [0, 0, 3, 1, 1107],
  [4, 0, 0, -1, 1021], [4, 0, -1, 1, 833], [0, 0, 1, -3, 777], [4, 0, -2, 1, 671],
  [2, 0, 0, -3, 607], [2, 0, 2, -1, 596], [2, -1, 1, -1, 491], [2, 0, -2, 1, -451],
  [0, 0, 3, -1, 439], [2, 0, 2, 1, 422], [2, 0, -3, -1, 421], [2, 1, -1, 1, -366],
  [2, 1, 0, 1, -351], [4, 0, 0, 1, 331], [2, -1, 1, 1, 315], [2, -2, 0, -1, 302],
  [0, 0, 1, 3, -283], [2, 1, 1, -1, -229], [1, 1, 0, -1, 223], [1, 1, 0, 1, 223],
  [0, 1, -2, -1, -220], [2, 1, -1, -1, -220], [1, 0, 1, 1, -185], [2, -1, -2, -1, 181],
  [0, 1, 2, 1, -177], [4, 0, -2, -1, 176], [4, -1, -1, -1, 166], [1, 0, 1, -1, -164],
  [4, 0, 1, -1, 132], [1, 0, -1, -1, -119], [4, -1, 0, -1, 115], [2, -2, 0, 1, 107],
];

/** Geocentric ecliptic longitude / latitude (deg, mean equinox of date) and distance (km); T in TT centuries. */
export function moonEcliptic(T) {
  const Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T ** 2 + T ** 3 / 538841 - T ** 4 / 65194000;
  const D = (297.8501921 + 445267.1114034 * T - 0.0018819 * T ** 2 + T ** 3 / 545868 - T ** 4 / 113065000) * D2R;
  const M = (357.5291092 + 35999.0502909 * T - 0.0001536 * T ** 2 + T ** 3 / 24490000) * D2R;
  const Mp = (134.9633964 + 477198.8675055 * T + 0.0087414 * T ** 2 + T ** 3 / 69699 - T ** 4 / 14712000) * D2R;
  const F = (93.2720950 + 483202.0175233 * T - 0.0036539 * T ** 2 - T ** 3 / 3526000 + T ** 4 / 863310000) * D2R;
  const A1 = (119.75 + 131.849 * T) * D2R;
  const A2 = (53.09 + 479264.290 * T) * D2R;
  const A3 = (313.45 + 481266.484 * T) * D2R;
  const E = 1 - 0.002516 * T - 0.0000074 * T ** 2;
  const ef = (m) => (Math.abs(m) === 1 ? E : Math.abs(m) === 2 ? E * E : 1);
  let sl = 0, sr = 0, sb = 0;
  for (const [d, m, mp, f, l, r] of MOON_LR) {
    const ang = d * D + m * M + mp * Mp + f * F, e = ef(m);
    sl += l * e * sin(ang);
    sr += r * e * cos(ang);
  }
  for (const [d, m, mp, f, b] of MOON_B) sb += b * ef(m) * sin(d * D + m * M + mp * Mp + f * F);
  const Lr = Lp * D2R;
  sl += 3958 * sin(A1) + 1962 * sin(Lr - F) + 318 * sin(A2);
  sb += -2235 * sin(Lr) + 382 * sin(A3) + 175 * sin(A1 - F) + 175 * sin(A1 + F) + 127 * sin(Lr - Mp) - 115 * sin(Lr + Mp);
  return [mod(Lp + sl / 1e6, 360), sb / 1e6, 385000.56 + sr / 1000];
}

/** Apparent geocentric Moon of date: [ra, dec, dist_km]. */
export function moon(jd) {
  const T = (jde(jd) - 2451545.0) / 36525;
  const [lon, lat, dist] = moonEcliptic(T);
  const [dpsi, deps] = nutation(T);
  const [ra, dec] = eclToEqu(lon + dpsi, lat, obliquity(T) + deps);
  return [ra, dec, dist];
}

// ------------------------------------------------------------------ planets (Standish table 1)
// a (AU), e, I, L, long. perihelion, long. node (deg), each with its rate per Julian century
const ELEM = {
  venus: [[0.72333566, 0.00000390], [0.00677672, -0.00004107], [3.39467605, -0.00078890],
    [181.97909950, 58517.81538729], [131.60246718, 0.00268329], [76.67984255, -0.27769418]],
  earth: [[1.00000261, 0.00000562], [0.01671123, -0.00004392], [-0.00001531, -0.01294668],
    [100.46457166, 35999.37244981], [102.93768193, 0.32327364], [0.0, 0.0]],
  mars: [[1.52371034, 0.00001847], [0.09339410, 0.00007882], [1.84969142, -0.00813131],
    [-4.55343205, 19140.30268499], [-23.94362959, 0.44441088], [49.55953891, -0.29257343]],
  jupiter: [[5.20288700, -0.00011607], [0.04838624, -0.00013253], [1.30439695, -0.00183714],
    [34.39644051, 3034.74612775], [14.72847983, 0.21252668], [100.47390909, 0.20469106]],
  saturn: [[9.53667594, -0.00125060], [0.05386179, -0.00050991], [2.48599187, 0.00193609],
    [49.95424423, 1222.49362201], [92.59887831, -0.41897216], [113.66242448, -0.28867794]],
};
const EPS_J2000 = 23.43928;

function kepler(M, e) {
  let E = M + e * sin(M);
  for (let k = 0; k < 12; k++) E -= (E - e * sin(E) - M) / (1 - e * cos(E));
  return E;
}

/** Heliocentric ecliptic J2000 xyz (AU) of a planet; T in TT centuries. */
export function helioEcl(name, T) {
  const [[a0, ad], [e0, ed], [I0, Id], [L0, Ld], [w0, wd], [O0, Od]] = ELEM[name];
  const a = a0 + ad * T, e = e0 + ed * T, I = (I0 + Id * T) * D2R, L = L0 + Ld * T, w = w0 + wd * T;
  const O = (O0 + Od * T) * D2R;
  const om = w * D2R - O;
  const M = mod((L - w) * D2R + Math.PI, 2 * Math.PI) - Math.PI;
  const E = kepler(M, e);
  const xp = a * (cos(E) - e), yp = a * Math.sqrt(1 - e * e) * sin(E);
  return orbitToEcl(xp, yp, om, O, I);
}

export function orbitToEcl(xp, yp, om, O, I) {
  const co = cos(om), so = sin(om), cO = cos(O), sO = sin(O), cI = cos(I), sI = sin(I);
  return [
    (co * cO - so * sO * cI) * xp + (-so * cO - co * sO * cI) * yp,
    (co * sO + so * cO * cI) * xp + (-so * sO + co * cO * cI) * yp,
    (so * sI) * xp + (co * sI) * yp,
  ];
}

export function ecl2000ToEqu2000(v) {
  const e = EPS_J2000 * D2R;
  return [v[0], v[1] * cos(e) - v[2] * sin(e), v[1] * sin(e) + v[2] * cos(e)];
}

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm3 = (a) => Math.hypot(a[0], a[1], a[2]);

/** Geocentric RA/Dec of date (deg), distance (AU), Sun distance r (AU), phase angle (deg); one light-time pass. */
export function planet(name, jd) {
  const T = (jde(jd) - 2451545.0) / 36525;
  const earth = helioEcl("earth", T);
  const d = norm3(sub3(helioEcl(name, T), earth));
  const p = helioEcl(name, T - d / C_AU_PER_DAY / 36525);
  const geo = sub3(p, earth);
  const dist = norm3(geo), r = norm3(p), R = norm3(earth);
  const phase = Math.acos(Math.min(1, Math.max(-1, (r * r + dist * dist - R * R) / (2 * r * dist)))) * R2D;
  const eq = mulMV(precessionMatrix(T), ecl2000ToEqu2000(geo));
  const [ra, dec] = xyzToRadec(eq);
  return [ra, dec, dist, r, phase];
}

/** A J2000 position precessed to date (no proper motion / aberration). */
export function fixedStar(ra2000, dec2000, jd) {
  const T = (jde(jd) - 2451545.0) / 36525;
  const [ra, dec] = xyzToRadec(mulMV(precessionMatrix(T), radecToXyz(ra2000, dec2000)));
  return [ra, dec];
}

// ------------------------------------------------------------------ observer
function observerXyz(lat, lon, jd, hM = 0) {
  const phi = lat * D2R;
  const u = Math.atan(0.99664719 * Math.tan(phi));
  const rs = 0.99664719 * sin(u) + hM / 6378140 * sin(phi);
  const rc = cos(u) + hM / 6378140 * cos(phi);
  const lst = (gmstDeg(jd) + lon) * D2R;
  return [rc * cos(lst), rc * sin(lst), rs];
}

/** Parallax-corrected [ra, dec, dist] (deg, Earth radii). */
export function topocentric(ra, dec, distEr, lat, lon, jd) {
  return xyzToRadec(sub3(radecToXyz(ra, dec, distEr), observerXyz(lat, lon, jd)));
}

/** [altitude, azimuth] (deg; azimuth from north through east), no refraction. */
export function altaz(ra, dec, lat, lon, jd) {
  const H = (gmstDeg(jd) + lon - ra) * D2R;
  const d = dec * D2R, p = lat * D2R;
  const alt = Math.asin(sin(p) * sin(d) + cos(p) * cos(d) * cos(H));
  const az = Math.atan2(-cos(d) * sin(H), sin(d) * cos(p) - cos(d) * sin(p) * cos(H));
  return [alt * R2D, mod(az * R2D, 360)];
}

export const BODIES = ["sun", "moon", "core", "arm", "venus", "mars", "jupiter", "saturn"];

/** {alt, az, h0} at Unix time t: h0 is the altitude at which the body rises / sets (upper limb, refraction). */
export function bodyAltAz(body, t, lat, lon) {
  const jd = jdUtc(t);
  let ra, dec, h0;
  if (body === "sun") {
    [ra, dec] = sun(jd);
    h0 = H0_SUN;
  } else if (body === "moon") {
    const [mra, mdec, dkm] = moon(jd);
    let d;
    [ra, dec, d] = topocentric(mra, mdec, dkm / EARTH_R_KM, lat, lon, jd);
    h0 = H0_STAR - Math.asin(MOON_K / d) * R2D;            // topocentric semi-diameter
  } else if (body === "core" || body === "arm") {
    [ra, dec] = body === "core" ? fixedStar(CORE_RA_DEG, CORE_DEC_DEG, jd) : fixedStar(ARM_RA_DEG, ARM_DEC_DEG, jd);
    h0 = H0_STAR;
  } else {
    [ra, dec] = planet(body, jd);
    h0 = H0_STAR;
  }
  const [alt, az] = altaz(ra, dec, lat, lon, jd);
  return { alt, az, h0 };
}

/** numpy-style arange(t0, t1 + step, step) */
export function arange(t0, t1, step) {
  const n = Math.max(0, Math.ceil((t1 - t0) / step));
  const out = new Array(n);
  for (let k = 0; k < n; k++) out[k] = t0 + k * step;
  return out;
}

/** Times in [t0, t1] where the body's altitude crosses h (default: its rise / set altitude):
 *  [[t, +1 rising / -1 setting, az]]. Bisection to ~1 s. */
export function crossings(body, t0, t1, lat, lon, h = null, step = 600) {
  const ts = arange(t0, t1 + step, step);
  const f = ts.map((t) => { const b = bodyAltAz(body, t, lat, lon); return b.alt - (h == null ? b.h0 : h); });
  const out = [];
  for (let i = 0; i < ts.length - 1; i++) {
    if (Math.sign(f[i]) === Math.sign(f[i + 1])) continue;
    let a = ts[i], b = ts[i + 1], fa = f[i];
    for (let k = 0; k < 12; k++) {                                   // 600 s / 2^12 < 0.2 s
      const m = 0.5 * (a + b);
      const bm = bodyAltAz(body, m, lat, lon);
      const fm = bm.alt - (h == null ? bm.h0 : h);
      if ((fm > 0) === (fa > 0)) { a = m; fa = fm; } else b = m;
    }
    const tm = 0.5 * (a + b);
    if (tm >= t0 && tm <= t1) out.push([tm, f[i] < 0 ? 1 : -1, bodyAltAz(body, tm, lat, lon).az]);
  }
  return out;
}

/** Highest point strictly inside [t0, t1] (a real maximum, not a window edge): [t, alt] or null. */
export function culmination(body, t0, t1, lat, lon, step = 300) {
  const ts = arange(t0, t1 + step, step);
  let i = 0, best = -Infinity;
  ts.forEach((t, k) => { const a = bodyAltAz(body, t, lat, lon).alt; if (a > best) { best = a; i = k; } });
  if (i === 0 || i === ts.length - 1) return null;
  let a = ts[i - 1], b = ts[i + 1];
  const alt = (t) => bodyAltAz(body, t, lat, lon).alt;
  for (let k = 0; k < 30; k++) {
    const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3;
    if (alt(m1) < alt(m2)) a = m1; else b = m2;
  }
  const tm = 0.5 * (a + b);
  return [tm, alt(tm)];
}

// ------------------------------------------------------------------ phases and light
/** Moon phase angle (deg), illuminated fraction, position angle of the bright limb (deg, from celestial north
 *  through east), waxing flag, elongation (deg, 0 new .. 360). */
export function moonPhase(t) {
  const jd = jdUtc(t);
  const [sra, sdec, sR, slon] = sun(jd);
  const [mra, mdec, mkm] = moon(jd);
  const a0 = sra * D2R, d0 = sdec * D2R, a = mra * D2R, d = mdec * D2R;
  const cpsi = sin(d0) * sin(d) + cos(d0) * cos(d) * cos(a0 - a);
  const psi = Math.acos(Math.min(1, Math.max(-1, cpsi)));
  const R = sR * AU_KM;
  const i = Math.atan2(R * sin(psi), mkm - R * cos(psi));
  const k = (1 + cos(i)) / 2;
  const chi = Math.atan2(cos(d0) * sin(a0 - a), sin(d0) * cos(d) - cos(d0) * sin(d) * cos(a0 - a));
  const T = (jde(jd) - 2451545.0) / 36525;
  const elong = mod(moonEcliptic(T)[0] - slon, 360);
  return { phase_angle: i * R2D, illum: k, chi: mod(chi * R2D, 360), waxing: elong < 180, elong };
}

/** Moon's brightness relative to full, from phase alone (Allen: m = -12.73 + 0.026|a| + 4e-9 a^4). */
export function moonlightRatio(phaseAngleDeg) {
  const a = Math.abs(phaseAngleDeg);
  return 10 ** (-0.4 * (0.026 * a + 4e-9 * a ** 4));
}

export function venusPhase(t) {
  const jd = jdUtc(t);
  const [ra, dec, dist, , ph] = planet("venus", jd);
  const [sra, sdec] = sun(jd);
  const a0 = sra * D2R, d0 = sdec * D2R, a = ra * D2R, d = dec * D2R;
  const chi = Math.atan2(cos(d0) * sin(a0 - a), sin(d0) * cos(d) - cos(d0) * sin(d) * cos(a0 - a));
  return { phase_angle: ph, illum: (1 + cos(ph * D2R)) / 2, chi: mod(chi * R2D, 360), dist_au: dist };
}

// ------------------------------------------------------------------ eclipses (Meeus ch. 54)
/** Meeus ch. 54 for lunation k (integer: new Moon, +0.5: full Moon). Returns an eclipse object or null:
 *  {kind: solar|lunar, type, t_max, gamma, mag, pen_mag, semi_pen, semi_par, semi_tot (minutes)} */
export function eclipseAt(k) {
  const T = k / 1236.85;
  const jde_ = 2451550.09766 + 29.530588861 * k + 0.00015437 * T ** 2 - 0.000000150 * T ** 3 + 0.00000000073 * T ** 4;
  const M = (2.5534 + 29.10535670 * k - 0.0000014 * T ** 2 - 0.00000011 * T ** 3) * D2R;
  const Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T ** 2 + 0.00001238 * T ** 3 - 0.000000058 * T ** 4) * D2R;
  const F = (160.7108 + 390.67050284 * k - 0.0016118 * T ** 2 - 0.00000227 * T ** 3 + 0.000000011 * T ** 4) * D2R;
  const Om = (124.7746 - 1.56375588 * k + 0.0020672 * T ** 2 + 0.00000215 * T ** 3) * D2R;
  if (Math.abs(sin(F)) > 0.36) return null;
  const E = 1 - 0.002516 * T - 0.0000074 * T ** 2;
  const F1 = F - 0.02665 * D2R * sin(Om);
  const A1 = (299.77 + 0.107408 * k - 0.009173 * T ** 2) * D2R;
  const solar = Math.abs(k - Math.round(k)) < 0.25;
  let corr = solar ? (-0.4075 * sin(Mp) + 0.1721 * E * sin(M)) : (-0.4065 * sin(Mp) + 0.1727 * E * sin(M));
  corr += 0.0161 * sin(2 * Mp) - 0.0097 * sin(2 * F1) + 0.0073 * E * sin(Mp - M) - 0.0050 * E * sin(Mp + M)
    - 0.0023 * sin(Mp - 2 * F1) + 0.0021 * E * sin(2 * M) + 0.0012 * sin(Mp + 2 * F1) + 0.0006 * E * sin(2 * Mp + M)
    - 0.0004 * sin(3 * Mp) - 0.0003 * E * sin(M + 2 * F1) + 0.0003 * sin(A1) - 0.0002 * E * sin(M - 2 * F1)
    - 0.0002 * E * sin(2 * Mp - M) - 0.0002 * sin(Om);
  const P = 0.2070 * E * sin(M) + 0.0024 * E * sin(2 * M) - 0.0392 * sin(Mp) + 0.0116 * sin(2 * Mp)
    - 0.0073 * E * sin(Mp + M) + 0.0067 * E * sin(Mp - M) + 0.0118 * sin(2 * F1);
  const Q = 5.2207 - 0.0048 * E * cos(M) + 0.0020 * E * cos(2 * M) - 0.3299 * cos(Mp) - 0.0060 * E * cos(Mp + M)
    + 0.0041 * E * cos(Mp - M);
  const W = Math.abs(cos(F1));
  const gamma = (P * cos(F1) + Q * sin(F1)) * (1 - 0.0048 * W);
  const u = 0.0059 + 0.0046 * E * cos(M) - 0.0182 * cos(Mp) + 0.0004 * cos(2 * Mp) - 0.0005 * cos(M + Mp);
  const jdUt = jde_ + corr - deltaT(2000 + (jde_ - 2451545) / 365.25) / 86400;
  const t = unixJd(jdUt);
  const g = Math.abs(gamma);
  if (solar) {
    if (g > 1.5433 + u) return null;
    let type, mag;
    if (g < 0.9972) {
      if (u < 0) type = "total";
      else if (u > 0.0047) type = "annular";
      else type = u < 0.00464 * Math.sqrt(1 - gamma * gamma) ? "hybrid" : "annular";
      mag = 1;
    } else if (g < 0.9972 + Math.abs(u)) {
      type = u < 0 ? "total" : "annular"; mag = 1;                    // non-central
    } else {
      type = "partial"; mag = (1.5433 + u - g) / (0.5461 + 2 * u);
    }
    return { kind: "solar", type, t_max: t, gamma, mag, pen_mag: 0, semi_pen: 0, semi_par: 0, semi_tot: 0 };
  }
  const pen = (1.5573 + u - g) / 0.5450;
  const umb = (1.0128 - u - g) / 0.5450;
  if (pen <= 0) return null;
  const n = 0.5458 + 0.0400 * cos(Mp);
  const p = 1.0128 - u, tt = 0.4678 - u, h = 1.5573 + u;
  const semi = (x) => (x > g ? 60 / n * Math.sqrt(x * x - gamma * gamma) : 0);
  const type = umb >= 1 ? "total" : umb > 0 ? "partial" : "penumbral";
  return { kind: "lunar", type, t_max: t, gamma, mag: umb > 0 ? umb : pen, pen_mag: pen,
    semi_pen: semi(h), semi_par: semi(p), semi_tot: semi(tt) };
}

/** All solar and lunar eclipses with greatest eclipse in [t0, t1]. */
export function eclipses(t0, t1) {
  let k = Math.floor(((t0 / 86400 + 2440587.5 - 2451545) / 365.25) * 12.3685) - 1;
  const out = [];
  for (;;) {
    for (const kk of [k, k + 0.5]) {
      const e = eclipseAt(kk);
      if (e && e.t_max >= t0 && e.t_max <= t1) out.push(e);
    }
    if (unixJd(2451550.09766 + 29.530588861 * k) > t1 + 86400 * 30) break;
    k += 1;
  }
  return out.sort((a, b) => a.t_max - b.t_max);
}

/** Local circumstances of a solar eclipse: null if not seen from here, else {start, end, max_t, mag, sun_alt}. */
export function solarLocal(e, lat, lon, step = 60) {
  const ts = arange(e.t_max - 4 * 3600, e.t_max + 4 * 3600, step);
  let first = -1, last = -1, best = -1, bestMag = -Infinity, bestAlt = 0;
  ts.forEach((t, k) => {
    const jd = jdUtc(t);
    const [sra0, sdec0, sR] = sun(jd);
    const [sra, sdec, sdEr] = topocentric(sra0, sdec0, sR * AU_KM / EARTH_R_KM, lat, lon, jd);
    const [mra0, mdec0, mkm] = moon(jd);
    const [mra, mdec, mdEr] = topocentric(mra0, mdec0, mkm / EARTH_R_KM, lat, lon, jd);
    const a0 = sra * D2R, d0 = sdec * D2R, a1 = mra * D2R, d1 = mdec * D2R;
    const sep = Math.acos(Math.min(1, Math.max(-1, sin(d0) * sin(d1) + cos(d0) * cos(d1) * cos(a0 - a1)))) * R2D;
    const rs = Math.asin(696000 / (sdEr * EARTH_R_KM)) * R2D;
    const rm = Math.asin(MOON_K / mdEr) * R2D;
    const [alt] = altaz(sra, sdec, lat, lon, jd);
    if (sep < rs + rm && alt > H0_SUN) {
      if (first < 0) first = k;
      last = k;
      const mag = (rs + rm - sep) / (2 * rs);
      if (mag > bestMag) { bestMag = mag; best = k; bestAlt = alt; }
    }
  });
  if (first < 0) return null;
  return { start: ts[first], end: ts[last], max_t: ts[best], mag: bestMag, sun_alt: bestAlt };
}

/** Is the Moon above the horizon here at some point of the umbral phase (or the penumbral one if that's all)? */
export function lunarVisible(e, lat, lon) {
  const semi = e.semi_par > 0 ? e.semi_par : e.semi_pen;
  for (const t of arange(e.t_max - semi * 60, e.t_max + semi * 60 + 1, 120)) {
    const b = bodyAltAz("moon", t, lat, lon);
    if (b.alt > b.h0) return true;
  }
  return false;
}

// ------------------------------------------------------------------ meteor showers
export const SHOWERS = [["Quadrantid", 283.15], ["Perseid", 140.0], ["Geminid", 262.2]];   // solar longitude of peak

/** Time near tGuess (within ~half a year) when the Sun's apparent longitude equals targetDeg. */
export function sunLongitudeTime(targetDeg, tGuess) {
  let t = tGuess;
  for (let k = 0; k < 8; k++) {
    const lon = sun(jdUtc(t))[3];
    const d = mod(targetDeg - lon + 180, 360) - 180;
    t += d / 360 * 365.2422 * 86400;
    if (Math.abs(d) < 1e-5) break;
  }
  return t;
}
