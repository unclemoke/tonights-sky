// Clouds now: the latest weather-satellite pictures around a place, from NASA's GIBS tile service (no key, open to
// browsers). The pictures reach GIBS about 30-60 minutes after they're taken.
// - GOES-East and GOES-West (the Americas): GeoColor and clean infrared. At night GeoColor shows city lights where
//   the air is clear, low cloud and fog pale blue, and high cloud gray to white (from the infrared).
// - Himawari (East Asia, Australia, the west Pacific): clean infrared only.
// Clean infrared (10.3 µm): the colder the cloud top, the brighter, so high cloud stands out; thin cirrus is faint.
// Nothing for Europe, Africa or western Asia (no free tiles found from Meteosat).

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const D = Math.PI / 180;
export const SATS = [
  { name: "GOES-East", lon: -75.2, color: "GOES-East_ABI_GeoColor", ir: "GOES-East_ABI_Band13_Clean_Infrared" },
  { name: "GOES-West", lon: -137.2, color: "GOES-West_ABI_GeoColor", ir: "GOES-West_ABI_Band13_Clean_Infrared" },
  { name: "Himawari", lon: 140.7, color: null, ir: "Himawari_AHI_Band13_Clean_Infrared" },
];
export const COAST = "Coastlines_15m";             // coastlines (GIBS's label and border layers are empty in this projection)
const MAX_VIEW = 72;                                // degrees from the satellite's sub-point: farther is too slanted

const maxZ = (layer) => (/GeoColor/.test(layer) ? 7 : layer === COAST ? 13 : 6);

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
  const r = await fetch(`${GIBS}/1.0.0/${layer}/default/GoogleMapsCompatible_Level${maxZ(layer)}/all/${iso(start)}--${iso(end)}.xml`);
  if (!r.ok) throw new Error(`satellite list: HTTP ${r.status}`);
  const m = /<Domain>([^<]*)<\/Domain>/.exec(await r.text());
  const list = [];
  for (const part of (m?.[1] || "").split(",")) {
    const [a, b, p] = part.trim().split("/");
    const t0 = Date.parse(a) / 1000;
    if (!Number.isFinite(t0)) continue;
    const t1 = b ? Date.parse(b) / 1000 : t0, st = stepS(p);
    for (let t = t0; t <= t1 && list.length < 500; t += st) list.push(t);
  }
  list.sort((x, y) => x - y);
  if (!list.length) throw new Error("no recent satellite pictures");
  timesCache.set(layer, { at: Date.now(), list });
  return list;
}

const imgCache = new Map();
function tile(url) {
  if (!imgCache.has(url)) {
    imgCache.set(url, new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => resolve(im);
      im.onerror = () => { imgCache.delete(url); resolve(null); };   // missing tile (off the disk): left empty
      im.src = url;
    }));
    if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value);
  }
  return imgCache.get(url);
}

const tileUrl = (layer, t, z, y, x) =>          // t null: a layer without times (the coastlines)
  `${GIBS}/${layer}/default/${t == null ? "" : `${iso(t)}/`}GoogleMapsCompatible_Level${maxZ(layer)}/${z}/${y}/${x}.png`;

/** Web Mercator world pixel of lat / lon at zoom z (256 px tiles). */
function worldPx(lat, lon, z) {
  const n = 256 * 2 ** z, s = Math.sin(Math.max(-85, Math.min(85, lat)) * D);
  return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

/** Miles per pixel at zoom z here. */
export const miPerPx = (lat, z) => 156543.03392 * Math.cos(lat * D) / 2 ** z / 1609.344;

/** A w x h canvas of `layer` at time t (null for the coastlines) centered on lat / lon at zoom z
 *  (a layer that stops short of z is scaled up). Resolves once every tile has loaded or failed. */
export async function picture(layer, t, lat, lon, z, w, h = w) {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d");
  const zs = Math.min(z, maxZ(layer)), k = 2 ** (z - zs), N = 2 ** zs;
  const [X, Y] = worldPx(lat, lon, zs);
  const x0 = X - w / 2 / k, y0 = Y - h / 2 / k, x1 = X + w / 2 / k, y1 = Y + h / 2 / k;
  const jobs = [];
  for (let ty = Math.max(0, Math.floor(y0 / 256)); ty <= Math.min(N - 1, Math.floor(y1 / 256)); ty++) {
    for (let tx = Math.floor(x0 / 256); tx <= Math.floor(x1 / 256); tx++) {
      const col = ((tx % N) + N) % N;
      jobs.push(tile(tileUrl(layer, t, zs, ty, col)).then((im) => {
        if (im) ctx.drawImage(im, (tx * 256 - x0) * k, (ty * 256 - y0) * k, 256 * k, 256 * k);
      }));
    }
  }
  await Promise.all(jobs);
  return cv;
}
