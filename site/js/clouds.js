// Clouds now: the latest weather-satellite pictures around a place, as map tiles that browsers may load from any site.
// - NASA GIBS (no key): GOES-East and GOES-West GeoColor and clean infrared; Himawari clean infrared. Pictures reach it
//   about 30-60 minutes after they're taken. At night GeoColor shows city lights where the air is clear, low cloud and
//   fog pale blue, and high cloud gray to white (from the infrared). Clean infrared (10.3 µm): the colder the cloud
//   top, the brighter, so high cloud stands out; thin cirrus is faint.
// - SSEC RealEarth (University of Wisconsin-Madison, no key): the RGB recipes forecasters use to tell cloud types
//   apart: Night Microphysics, Day Cloud Type (GOES) or Day Microphysics (Himawari), and Dust, about 10-20 minutes
//   after they're taken, with a color key for each.
// Nothing for Europe, Africa or western Asia (no free tiles found from Meteosat).
// RealEarth names GOES-East and GOES-West by spacecraft (G19, G18): when NOAA swaps one, its names change.

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const RE = "https://realearth.ssec.wisc.edu/api";
const D = Math.PI / 180;
// Layers: a GIBS layer name, or "re:" and a RealEarth product. key: the RealEarth product whose color key fits
// (RealEarth's own keys for Himawari's Night Microphysics and Dust are blank; the recipe is the same as GOES's).
export const SATS = [
  { name: "GOES-East", lon: -75.2, color: "GOES-East_ABI_GeoColor", ir: "GOES-East_ABI_Band13_Clean_Infrared",
    night: "re:G19-ABI-FD-night-microphysics", day: "re:G19-ABI-FD-day-microphysics-abi", dust: "re:G19-ABI-FD-dust" },
  { name: "GOES-West", lon: -137.2, color: "GOES-West_ABI_GeoColor", ir: "GOES-West_ABI_Band13_Clean_Infrared",
    night: "re:G18-ABI-FD-night-microphysics", day: "re:G18-ABI-FD-day-microphysics-abi", dust: "re:G18-ABI-FD-dust" },
  { name: "Himawari", lon: 140.7, color: null, ir: "Himawari_AHI_Band13_Clean_Infrared",
    night: "re:HIMAWARI-night-microphysics", day: "re:HIMAWARI-day-microphysics-ahi", dust: "re:HIMAWARI-dust",
    key: { "re:HIMAWARI-night-microphysics": "G18-ABI-FD-night-microphysics", "re:HIMAWARI-dust": "G18-ABI-FD-dust" } },
];
export const isRE = (layer) => layer.startsWith("re:");
export const COAST = "Coastlines_15m";             // coastlines (GIBS's label and border layers are empty in this projection)
const MAX_VIEW = 72;                                // degrees from the satellite's sub-point: farther is too slanted

const maxZ = (layer) => (/GeoColor/.test(layer) || isRE(layer) ? 7 : layer === COAST ? 13 : 6);
const WAIT = 15e3;                                  // a list or tile slower than this is given up on

/** The satellite that sees lat / lon best, or null. */
export function satFor(lat, lon) {
  let best = null, bestC = Infinity;
  for (const s of SATS) {
    const dl = ((lon - s.lon + 540) % 360) - 180;
    const c = Math.acos(Math.cos(lat * D) * Math.cos(dl * D)) / D;
    if (c < bestC) { bestC = c; best = s; }
  }
  return bestC <= MAX_VIEW ? best : null;
}

const iso = (t) => new Date(t * 1000).toISOString().slice(0, 19) + "Z";
const stepS = (p) => {                              // ISO 8601 duration like PT10M -> seconds
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?/.exec(p || "") || [];
  return (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 || 600;
};

const timesCache = new Map();
/** The picture times (unix s, oldest first) of a layer over the last `hours`, from GIBS's own list. */
export async function times(layer, hours = 3) {
  const c = timesCache.get(layer);
  if (c && Date.now() - c.at < 5 * 60e3) return c.list;
  const end = Math.floor(Date.now() / 1000), start = end - hours * 3600;
  const list = [];
  if (isRE(layer)) {                                // ["20261221.071022", ...] for the last week
    const id = layer.slice(3);
    const j = await getJson(`${RE}/times?products=${id}`);
    for (const s of j[id] || []) {
      const m = /^(\d{4})(\d\d)(\d\d)\.(\d\d)(\d\d)(\d\d)$/.exec(s);
      const t = m && Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) / 1000;
      if (t >= start) list.push(t);
    }
  } else {
    const r = await getRes(`${GIBS}/1.0.0/${layer}/default/GoogleMapsCompatible_Level${maxZ(layer)}/all/${iso(start)}--${iso(end)}.xml`);
    gibsTimes(await r.text(), list);
  }
  list.sort((x, y) => x - y);
  if (!list.length) throw new Error("no recent satellite pictures");
  timesCache.set(layer, { at: Date.now(), list });
  return list;
}

/** A fetch that gives up after WAIT. */
async function getRes(url) {
  const r = await fetch(url, AbortSignal.timeout ? { signal: AbortSignal.timeout(WAIT) } : {});
  if (!r.ok) throw new Error(`satellite list: HTTP ${r.status}`);
  return r;
}
const getJson = async (url) => (await getRes(url)).json();

function gibsTimes(xml, list) {
  const m = /<Domain>([^<]*)<\/Domain>/.exec(xml);
  for (const part of (m?.[1] || "").split(",")) {
    const [a, b, p] = part.trim().split("/");
    const t0 = Date.parse(a) / 1000;
    if (!Number.isFinite(t0)) continue;
    const t1 = b ? Date.parse(b) / 1000 : t0, st = stepS(p);
    for (let t = t0; t <= t1 && list.length < 500; t += st) list.push(t);
  }
}

/** The URL of RealEarth's color key (a 320 px wide picture) for a RealEarth layer of `sat`, or null. */
export const keyUrl = (sat, layer) =>
  isRE(layer) ? `${RE}/legend?products=${sat.key?.[layer] || layer.slice(3)}` : null;

let irKey = null;
/** The clean-infrared colors from GIBS's color map: [{rgb: "r,g,b", lo, hi}] in °C, coldest first. */
export function irScale() {
  return irKey ||= getRes("https://gibs.earthdata.nasa.gov/colormaps/v1.3/Clean_Longwave_Infrared_Window_Band.xml")
    .then((r) => r.text())
    .then((x) => {
      const out = [];
      for (const m of x.matchAll(/<LegendEntry rgb="([\d,]+)" tooltip="(-?[\d.]+) – (-?[\d.]+)"/g)) out.push({ rgb: m[1], lo: +m[2], hi: +m[3] });
      if (out.length < 20) throw new Error("no color map");
      return out;
    })
    .catch((e) => { irKey = null; throw e; });
}

const imgCache = new Map();
function tile(url) {
  if (!imgCache.has(url)) {
    imgCache.set(url, new Promise((resolve) => {
      const im = new Image();
      const fail = () => { clearTimeout(slow); im.onload = im.onerror = null; imgCache.delete(url); im.src = ""; resolve(null); };
      const slow = setTimeout(fail, WAIT);           // a stuck tile is left empty, not waited for
      im.crossOrigin = "anonymous";
      im.onload = () => { clearTimeout(slow); resolve(im); };
      im.onerror = fail;                            // missing tile (off the disk, not made yet): left empty
      im.src = url;
    }));
    if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value);
  }
  return imgCache.get(url);
}

const reTime = (t) => iso(t).replace(/[-:]/g, "").replace("T", "_").slice(0, 15);   // 20261221_071022
const tileUrl = (layer, t, z, y, x) =>          // t null: a layer without times (the coastlines)
  isRE(layer) ? `${RE}/image?products=${layer.slice(3)}_${reTime(t)}&x=${x}&y=${y}&z=${z}`
    : `${GIBS}/${layer}/default/${t == null ? "" : `${iso(t)}/`}GoogleMapsCompatible_Level${maxZ(layer)}/${z}/${y}/${x}.png`;

/** Web Mercator world pixel of lat / lon at zoom z (256 px tiles). */
function worldPx(lat, lon, z) {
  const n = 256 * 2 ** z, s = Math.sin(Math.max(-85, Math.min(85, lat)) * D);
  return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

/** Miles per pixel at zoom z here. */
export const miPerPx = (lat, z) => 156543.03392 * Math.cos(lat * D) / 2 ** z / 1609.344;

/** A w x h canvas of `layer` at time t (null for the coastlines) centered on lat / lon at zoom z
 *  (a layer that stops short of z is scaled up). t may be a list, newest first: a tile missing at the first time is
 *  taken from the next (GIBS lists a new time before all its servers have it, and answers "not found" at random for
 *  some 20 minutes). Resolves once every tile has loaded, failed or timed out; onTile(canvas, done, of) is called as
 *  each one lands. The canvas's `missing` counts the tiles left empty, `older` those from a later time in the list. */
export async function picture(layer, t, lat, lon, z, w, h = w, onTile = null) {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h; cv.missing = 0; cv.older = 0; cv.tiles = 0;
  const tl = Array.isArray(t) ? t : [t];
  const get = async (y, x) => {                   // the tile from the first time that has it
    for (let i = 0; i < tl.length; i++) {
      const im = await tile(tileUrl(layer, tl[i], zs, y, x));
      if (im) { if (i) cv.older++; return im; }
    }
    return null;
  };
  const ctx = cv.getContext("2d");
  const zs = Math.min(z, maxZ(layer)), k = 2 ** (z - zs), N = 2 ** zs;
  const [X, Y] = worldPx(lat, lon, zs);
  const x0 = X - w / 2 / k, y0 = Y - h / 2 / k, x1 = X + w / 2 / k, y1 = Y + h / 2 / k;
  const jobs = [];
  let done = 0;
  for (let ty = Math.max(0, Math.floor(y0 / 256)); ty <= Math.min(N - 1, Math.floor(y1 / 256)); ty++) {
    for (let tx = Math.floor(x0 / 256); tx <= Math.floor(x1 / 256); tx++) {
      const col = ((tx % N) + N) % N;
      jobs.push(get(ty, col).then((im) => {
        // whole pixels: tiles placed at fractions leave a half-covered seam row where they meet
        const dx = Math.round((tx * 256 - x0) * k), dy = Math.round((ty * 256 - y0) * k);
        if (im) ctx.drawImage(im, dx, dy, Math.round(((tx + 1) * 256 - x0) * k) - dx, Math.round(((ty + 1) * 256 - y0) * k) - dy);
        else cv.missing++;
        onTile?.(cv, ++done, jobs.length);
      }));
    }
  }
  cv.tiles = jobs.length;
  await Promise.all(jobs);
  return cv;
}

/** RealEarth's color key (black text on white, a black-edged swatch at x 3-21 on each line) redrawn for a dark page:
 *  its title line and the empty right side cut off, the grays turned light-on-dark, the swatches left as they are
 *  (a swatch row is one whose column 2, the box's left edge, is black). */
export function darkKey(img, bg = [10, 14, 20], fg = [200, 210, 222]) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const a = document.createElement("canvas");
  a.width = w; a.height = h;
  const ac = a.getContext("2d");
  ac.drawImage(img, 0, 0);
  const d = ac.getImageData(0, 0, w, h).data;
  const px = (x, y) => (y * w + x) * 4;
  const white = (x, y) => d[px(x, y)] > 250 && d[px(x, y) + 1] > 250 && d[px(x, y) + 2] > 250;
  let top = 1;                                       // the first all-white row below the title
  for (let y = 3; y < Math.min(h, 30); y++) {
    let all = true;
    for (let x = 2; x < w - 2 && all; x++) all = white(x, y);
    if (all) { top = y; break; }
  }
  let right = 24;                                    // the rightmost dark pixel of the text
  for (let y = top; y < h - 1; y++) for (let x = w - 3; x > right; x--) if (!white(x, y)) { right = x; break; }
  const W = Math.min(w - 2, right + 4), H = h - 1 - top;
  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const oc = out.getContext("2d"), od = oc.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = px(x + 1, y + top), o = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
    const swatch = x + 1 >= 3 && x + 1 <= 21 && d[px(2, y + top)] < 60;   // inside a black-edged swatch box
    if (!swatch && Math.max(r, g, b) - Math.min(r, g, b) < 16) {
      const k = 1 - (r + g + b) / 765;               // white -> background, black -> text color
      for (let c = 0; c < 3; c++) od.data[o + c] = bg[c] + (fg[c] - bg[c]) * k;
    } else { od.data[o] = r; od.data[o + 1] = g; od.data[o + 2] = b; }
    od.data[o + 3] = 255;
  }
  oc.putImageData(od, 0, 0);
  return out;
}

/** Where lat / lon falls on a w x h map of zoom z centered on clat / clon (pixels; the world wraps east-west). */
export function toPx(lat, lon, clat, clon, z, w, h = w) {
  const n = 256 * 2 ** z, [X, Y] = worldPx(lat, lon, z), [CX, CY] = worldPx(clat, clon, z);
  let dx = X - CX;
  dx -= Math.round(dx / n) * n;
  return [w / 2 + dx, h / 2 + Y - CY];
}
