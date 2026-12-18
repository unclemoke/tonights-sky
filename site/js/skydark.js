// Sky darkness: the light-pollution zone here, the nearest darker skies within 100 miles, and a map. Port of the
// original Python skydark.py, reading 5-degree PNG tiles (tools/build_dark_tiles.py) instead of one memory-mapped grid.
// dark/manifest.json lists the sources (World Atlas 2016 by default; another atlas can be added beside it).

const MI_KM = 1.609344;
export const RADIUS_MI = 100;
const MAP_MI_PX = 0.5;
const WATER = 15, OUTSIDE = 255;
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

let manifestP = null;
export function manifest() {
  manifestP ||= fetch("dark/manifest.json").then((r) => {
    if (!r.ok) throw new Error("no sky-darkness data on this site");
    return r.json();
  });
  manifestP.catch(() => { manifestP = null; });
  return manifestP;
}

const tileCache = new Map();             // "source/key" -> Promise<Uint8Array | null>

async function decode(url, n) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`tile ${r.status}`);
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const cv = document.createElement("canvas");
  cv.width = n; cv.height = n;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, n, n).data, z = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) z[i] = Math.round(d[i * 4] / 16);
  return z;
}

class Grid {
  constructor(src) {
    this.src = src;
    this.ppd = src.ppd;
    this.T = src.tile_deg * src.ppd;              // tile size, px
    [this.west, this.south, this.east, this.north] = src.box;
    this.H = (this.north - this.south) * this.ppd;
    this.W = 360 * this.ppd;
  }
  key(tr, tc) {
    const south = this.north - (tr + 1) * this.src.tile_deg, west = -180 + tc * this.src.tile_deg;
    return `${south}_${west}`;
  }
  tile(tr, tc) {
    const key = this.key(tr, tc), kind = this.src.tiles[key];
    if (!kind) return Promise.resolve(null);       // all water
    if (kind === "0") return Promise.resolve(0);   // all zone 0 land
    const ck = `${this.src.id}/${key}`;
    if (!tileCache.has(ck)) {
      const p = decode(`dark/${this.src.id}/${key}.png`, this.T);
      p.catch(() => tileCache.delete(ck));
      tileCache.set(ck, p);
      if (tileCache.size > 40) tileCache.delete(tileCache.keys().next().value);
    }
    return tileCache.get(ck);
  }
  /** Zone numbers for rows r0..r1-1, cols c0..c1-1 (global grid; cols wrap round the world). */
  async window(r0, r1, c0, c1) {
    const h = r1 - r0, w = c1 - c0, out = new Uint8Array(h * w).fill(WATER);
    const T = this.T, jobs = [];
    for (let tr = Math.floor(r0 / T); tr <= Math.floor((r1 - 1) / T); tr++) {
      for (let tcu = Math.floor(c0 / T); tcu <= Math.floor((c1 - 1) / T); tcu++) {
        const tc = ((tcu % (this.W / T)) + this.W / T) % (this.W / T);
        jobs.push(this.tile(tr, tc).then((z) => {
          for (let r = Math.max(r0, tr * T); r < Math.min(r1, (tr + 1) * T); r++) {
            for (let c = Math.max(c0, tcu * T); c < Math.min(c1, (tcu + 1) * T); c++) {
              out[(r - r0) * w + (c - c0)] = z === null ? WATER : z === 0 ? 0 : z[(r - tr * T) * T + (c - tcu * T)];
            }
          }
        }));
      }
    }
    await Promise.all(jobs);
    return out;
  }
}

const bearing = (x, y) => {
  const b = ((Math.atan2(x, y) * 180 / Math.PI) + 360) % 360;
  return { brg: Math.round(b), dir: COMPASS[Math.floor((b + 11.25) / 22.5) % 16] };
};

/** Zone numbers at [[lat, lon], ...] (null on water or off the map): {zones, table (the manifest's zones), source}. */
export async function zonesAt(points, sourceId = null) {
  const man = await manifest();
  const sources = man.sources.filter((s) => s.tiles);
  const src = sources.find((s) => s.id === sourceId) || [...sources].sort((a, b) => (a.open ? 0 : 1) - (b.open ? 0 : 1))[0];
  if (!src) throw new Error("no sky-darkness data on this site");
  const g = new Grid(src);
  const zones = await Promise.all(points.map(async ([lat, lon]) => {
    const lonW = ((lon + 180) % 360 + 360) % 360 - 180;
    if (lat >= g.north || lat < g.south || lonW < g.west || lonW >= g.east) return null;
    const r = Math.floor((g.north - lat) * g.ppd), c = Math.floor((lonW + 180) * g.ppd);
    const z = (await g.window(r, r + 1, c, c + 1))[0];
    return z === WATER ? null : z;
  }));
  return { zones, table: man.zones, source: src.short };
}

/** {here, darker, darkest, zones, water_rgb, source, sources, map?} for lat / lon, or {error}. */
export async function here(lat, lon, { withMap = false, sourceId = null } = {}) {
  const man = await manifest();
  const sources = man.sources.filter((s) => s.tiles);
  const order = (s) => (s.open ? 0 : 1);
  const src = sources.find((s) => s.id === sourceId) || [...sources].sort((a, b) => order(a) - order(b))[0];
  if (!src) return { error: "no sky-darkness data on this site" };
  const g = new Grid(src);
  const zinfo = (z) => ({ z, name: man.zones[z].name, mag: man.zones[z].mag, lpi: man.zones[z].lpi });
  const base = { radius_mi: RADIUS_MI, zones: man.zones, water_rgb: man.water_rgb, source: src,
    sources: sources.map((s) => ({ id: s.id, short: s.short })) };
  const lonW = ((lon + 180) % 360 + 360) % 360 - 180;
  if (lat >= g.north || lat < g.south || lonW < g.west || lonW >= g.east) {
    return { ...base, error: `outside the map (${src.short})` };
  }
  const r = (g.north - lat) * g.ppd, c = (lonW + 180) * g.ppd;
  const dlat = RADIUS_MI * MI_KM / 111.2;
  const coslat = Math.max(0.05, Math.cos(lat * Math.PI / 180));
  const dlon = dlat / coslat;
  const r0 = Math.max(0, Math.floor(r - dlat * g.ppd) - 1), r1 = Math.min(g.H, Math.floor(r + dlat * g.ppd) + 2);
  const c0 = Math.floor(c - dlon * g.ppd) - 1, c1 = Math.floor(c + dlon * g.ppd) + 2;
  const win = await g.window(r0, r1, c0, c1);
  const h = r1 - r0, w = c1 - c0;
  const ys = Float64Array.from({ length: h }, (_, i) => (r - (r0 + i + 0.5)) / g.ppd * 111.2 / MI_KM);          // + north
  const xs = Float64Array.from({ length: w }, (_, j) => ((c0 + j + 0.5) - c) / g.ppd * 111.2 * coslat / MI_KM); // + east
  const dist = (i, j) => Math.hypot(xs[j], ys[i]);

  let zHere = win[(Math.floor(r) - r0) * w + (Math.floor(c) - c0)];
  if (zHere === WATER) {                      // on a lake or the coast's edge: the nearest land pixel within 5 mi
    let bd = Infinity;
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      const v = win[i * w + j];
      if (v !== WATER) { const d = dist(i, j); if (d <= 5 && d < bd) { bd = d; zHere = v; } }
    }
  }
  const out = { ...base, here: zHere === WATER ? null : zinfo(zHere) };
  // nearest pixel of each zone darker than here (land, inside the circle); a zone is left out when a darker one is
  // no farther
  const top = zHere === WATER ? man.zones.length : zHere;
  const nearest = new Array(top).fill(null);   // per zone: [dist, i, j] of the nearest pixel of that zone exactly
  let zmin = Infinity;
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const v = win[i * w + j];
    if (v === WATER) continue;
    const d = dist(i, j);
    if (d > RADIUS_MI) continue;
    if (v < zmin) zmin = v;
    if (v < top && (!nearest[v] || d < nearest[v][0])) nearest[v] = [d, i, j];
  }
  const darker = [];
  let best = null, bestD = Infinity;
  for (let z = 0; z < top; z++) {
    if (nearest[z] && (!best || nearest[z][0] < best[0])) best = nearest[z];       // nearest pixel with zone <= z
    if (!best) continue;
    const [dm, i, j] = best;
    if (dm >= bestD - 0.5) continue;
    bestD = dm;
    darker.push({ ...zinfo(win[i * w + j]), mi: +dm.toFixed(1), ...bearing(xs[j], ys[i]), x_mi: +xs[j].toFixed(2),
      y_mi: +ys[i].toFixed(2) });
  }
  darker.sort((a, b) => a.mi - b.mi);
  out.darker = darker;
  if (Number.isFinite(zmin)) out.darkest = zinfo(zmin);
  if (withMap) {
    const n = Math.round(2 * RADIUS_MI / MAP_MI_PX) + 1, img = new Uint8Array(n * n).fill(OUTSIDE);
    for (let a = 0; a < n; a++) {
      const yy = -((a - (n - 1) / 2) * MAP_MI_PX);
      const rr = Math.floor(r - yy * MI_KM / 111.2 * g.ppd) - r0;
      for (let b = 0; b < n; b++) {
        const xx = (b - (n - 1) / 2) * MAP_MI_PX;
        if (Math.hypot(xx, yy) > RADIUS_MI) continue;
        const cc = Math.floor(c + xx * MI_KM / (111.2 * coslat) * g.ppd) - c0;
        if (rr >= 0 && rr < h && cc >= 0 && cc < w) img[a * n + b] = win[rr * w + cc];
      }
    }
    out.map = { n, mi_px: MAP_MI_PX, img };
  }
  return out;
}
