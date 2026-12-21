// Tonight's Sky App: the background job (bundled by tools/build_www.mjs into www/runner.js for
// @capacitor/background-runner). Android runs the "check" event every 30 minutes or so (WorkManager); the app's
// Notifications panel sends the others. Everything happens on the phone: the data comes straight from each source,
// the page's own code decides, and the alerts are local notifications set for exact times (AlarmManager).
//
// Events:
//   check   {}                  where am I, fetch, decide, (re)schedule; returns the run's log
//   config  {cfg?, pos?, run?}  save settings and/or the page's latest device position; run: then check
//   status  {}                  settings, the last run's log, what's scheduled
//   test    {inSec?}            a sample notification now (or inSec seconds from now)
/* global CapacitorKV, CapacitorNotifications, CapacitorGeolocation, CapacitorDevice */
import "./shims.js";
import * as O from "../../site/js/online.js";
import * as A from "../../site/js/astrocalc.js";
import * as EV from "../../site/js/events.js";
import { migrate, wanted, reconcile, idOf, auroraBars, keyOf } from "./alerts.js";

const K = (k) => `app:${k}`;
const getJ = (k, d = null) => { try { const v = localStorage.getItem(K(k)); return v ? JSON.parse(v) : d; } catch { return d; } };
const setJ = (k, v) => localStorage.setItem(K(k), JSON.stringify(v));
const cfgNow = () => migrate(getJ("cfg"));
const CHANNEL = "sights";                 // made by the app (MainActivity): high importance, so alerts pop up
const NEVER = "2099-01-01T00:00:00.000Z";
const POS_MAX_AGE = 7 * 86400;            // an older stored position isn't used

// The plugin reads scheduleAt as "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'" in the phone's own zone (the Z is taken literally),
// so the time goes in as local wall-clock time
function plugTime(tSec) {
  const d = new Date(tSec * 1000), p = (n, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.000Z`;
}

function notify(list) {
  if (!list.length) return;
  CapacitorNotifications.schedule(list.map((n) => ({ id: n.id, title: n.title, body: n.body, channelId: CHANNEL,
    autoCancel: true, scheduleAt: n.at === "never" ? NEVER : plugTime(n.at) })));
}

/** Where the alerts are for: the fixed place, or the phone's last known position (else the last one the app saw). */
function whereNow(cfg, now, notes) {
  if (cfg.where === "fixed" && cfg.fixed && Number.isFinite(cfg.fixed.lat)) return { ...cfg.fixed, how: "fixed place" };
  try {
    const p = typeof CapacitorGeolocation !== "undefined" ? CapacitorGeolocation.getCurrentPosition() : null;
    const q = typeof p === "string" ? JSON.parse(p) : p;
    if (q && Number.isFinite(q.latitude)) {
      const pos = { lat: q.latitude, lon: q.longitude, t: now, how: "phone location" };
      setJ("pos", pos);
      return pos;
    }
    notes.push("no location from the phone");
  } catch (ex) { notes.push(`location: ${ex.message || ex}`); }
  const pos = getJ("pos");
  if (pos && now - pos.t < POS_MAX_AGE) return { ...pos, how: `last known (${Math.round((now - pos.t) / 3600)} h old)` };
  if (cfg.fixed && Number.isFinite(cfg.fixed.lat)) return { ...cfg.fixed, how: "fixed place (no location)" };
  return null;
}

// RocketLaunch.live's free feed (the next 5 launches anywhere, no key): the fallback when Launch Library refuses.
// From the shelved Web Push trial (worker/push.js on claude/astro-push-80ee5d). Ids start with "rll".
const RLL_SITES = [[/vandenberg/i, 11], [/kennedy/i, 27], [/cape canaveral/i, 12], [/starbase|boca chica/i, 143], [/wallops/i, 18]];
async function rllLaunches(sites) {
  const r = await fetch("https://fdo.rocketlaunch.live/json/launches/next/5", { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`server said ${r.status}`);
  const out = [];
  for (const x of (await r.json()).result || []) {
    const where = `${x.pad?.name || ""} ${x.pad?.location?.name || ""}`;
    const site = sites.find((st) => RLL_SITES.some(([re, id]) => id === st.id && re.test(where)));
    const iso = x.t0 || x.win_open;
    const t = iso ? Date.parse(iso) / 1000 : NaN;
    if (!site || !Number.isFinite(t)) continue;
    out.push({ id: `rll${x.id}`, t, mission: String(x.name || "a launch"), rocket: String(x.vehicle?.name || ""), status: "",
      precision: "Minute", loc_id: site.id, pad_lat: site.lat, pad_lon: site.lon, source: "RocketLaunch.live" });
  }
  return out;
}

const quiet = async (name, fn, notes) => {
  try { return await fn(); } catch (ex) { notes.push(`${name}: ${O.errText(ex)}`); return null; }
};

/** Fresh Starlink trains, as app.js does it, but SpaceX's ephemerides (~5 MB) only on Wi-Fi: on mobile data the
 *  trains are predicted from the launch alone (the first 36 h). */
async function trains(slLaunches, now, notes) {
  const fresh = (slLaunches || []).filter((L) => now - L.t > 2700 && now - L.t < 4 * 86400);
  if (!fresh.length) return [];
  const c = O.load("trains");
  if (c && now - c.t < 4 * 3600) return c.trains;
  if (c?.failT && now - c.failT < 7500) return c.trains || [];
  let wifi = false;
  try { const n = CapacitorDevice.getNetworkStatus(); wifi = /wifi/i.test(String(n?.connectionType)); } catch { /* unknown */ }
  if (!wifi) { notes.push("Starlink ephemerides: waiting for Wi-Fi"); return c?.trains || []; }
  try {
    const recs = await O.starlinkSupGP();
    const tr = EV.findTrains(recs, now).map((x) => ({ ...x, members: x.members.slice(0, 30) }));
    O.save("trains", { t: now, trains: tr });
    return tr;
  } catch (ex) {
    O.save("trains", { ...(c || {}), failT: now });
    notes.push(`Starlink ephemerides: ${O.errText(ex)}`);
    return c?.trains || [];
  }
}

async function check(why) {
  const t0 = Date.now(), now = t0 / 1000, notes = [];
  const cfg = cfgNow();
  const state = getJ("state", { planned: {}, fired: {} });
  const log = { t: Math.round(now), why, notes };
  if (!cfg.on) {
    const rec = reconcile([], state, now);
    notify(rec.cancel.map((c) => ({ id: c.id, title: "", body: "", at: "never" })));
    setJ("state", rec.state);
    log.off = true;
    setJ("log", log);
    return log;
  }
  const place = whereNow(cfg, now, notes);
  if (!place) { notes.push("no place yet: open the app once, or pick a fixed place"); setJ("log", log); return log; }
  // the phone's own zone (under QuickJS the Intl shim answers "local" and works in the phone's zone)
  place.zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
  log.place = { lat: +place.lat.toFixed(3), lon: +place.lon.toFixed(3), how: place.how, name: place.name || "" };
  { const b = auroraBars(place.lat, place.lon); log.bars = { eye: +b.eye.toFixed(1), cam: +b.cam.toFixed(1), top: b.overhead > 9 }; }

  // which sources this run needs (an item on in either group), and which came through: an alert of a kind whose
  // source was down is left as it was rather than cancelled
  const on = (...items) => items.some((i) => cfg[keyOf("d", i)] || cfg[keyOf("m", i)]);
  const need = { launch: on("jellyDusk", "jellyDawn", "launchOther"), iss: on("issDusk", "issDawn"),
    train: on("trainDusk", "trainDawn"), aurora: on("auroraEye", "auroraCam") };
  const covered = new Set();
  const data = {};
  data.kp = await quiet("Kp", () => O.kpData(), notes);
  if (data.kp || !need.aurora) covered.add("aurora-now");
  // aurora now (OVATION ~150 KB, the solar wind ~7 KB): only for a Moment-of aurora alert, and only once the Sun is 6° down
  if ((cfg.mAuroraEye || cfg.mAuroraCam) && A.bodyAltAz("sun", now, place.lat, place.lon).alt < -6) {
    data.aur = await quiet("OVATION / solar wind", () => O.auroraNow(place.lat, place.lon), notes);
  }
  const sites = O.sitesNear(place.lat, place.lon);
  if (need.launch && sites.length) {
    const soon = Object.values(state.planned || {}).some((p) => p.kind === "launch" && p.t - now < 3 * 3600);
    data.launches = await quiet("Launch Library", () => O.launches(sites, soon), notes);
    if (!data.launches) data.launches = await quiet("RocketLaunch.live", () => rllLaunches(sites), notes);
    if (data.launches) covered.add("launch");
  } else { if (need.launch) notes.push("no launch site within range"); covered.add("launch"); }
  data.wx = await quiet("forecast", () => O.forecastSeries(place.lat, place.lon), notes);
  if (need.iss) { data.iss = await quiet("ISS elements", () => O.iss(), notes); if (data.iss) covered.add("iss"); } else covered.add("iss");
  if (!need.train) covered.add("train");
  else {
    data.slLaunches = await quiet("Starlink launches", () => O.starlinkLaunches(now), notes);
    data.trains = await trains(data.slLaunches, now, notes);
    if (data.slLaunches) covered.add("train");
  }

  const next = (data.launches || []).filter((L) => L.t > now).sort((a, b) => a.t - b.t)[0];
  log.data = { kp: data.kp ? `${data.kp.kp ?? "?"} now, ${data.kp.rows.length} forecast rows` : null,
    aurora: data.aur ? `OVATION ${data.aur.ov ? `${data.aur.ov.over}% overhead, ${data.aur.ov.cam}% in sight` : "?"}; `
      + `solar wind ${data.aur.sw ? `Bz ${data.aur.sw.bz.toFixed(1)}, ${Math.round(data.aur.sw.speed ?? 0)} km/s` : "?"}` : null,
    launches: data.launches ? `${data.launches.length} from ${data.launches[0]?.source || "Launch Library"}`
      + (next ? `; next ${next.mission} in ${((next.t - now) / 3600).toFixed(1)} h` : "") : null,
    forecast: data.wx?.src || null, iss: data.iss ? `elements ${((now - Date.parse(data.iss.EPOCH + "Z") / 1000) / 86400).toFixed(1)} days old` : null,
    starlink: data.slLaunches ? `${data.slLaunches.length} launches in 4 days, ${(data.trains || []).length} trains tracked` : null };
  let want = [];
  try { want = wanted(cfg, place, now, data, notes); } catch (ex) { notes.push(`decide: ${ex.message || ex}`); }
  // the digest: only re-set (or cancelled) when every source it draws on came through; else the one set stays
  if (Object.entries(need).every(([k, n]) => !n || covered.has(k === "aurora" ? "aurora-now" : k))) covered.add("digest");
  else want = want.filter((w) => w.kind !== "digest" || !state.planned?.[w.key]);
  const rec = reconcile(want, state, now, covered);
  notify(rec.schedule);
  notify(rec.cancel.map((c) => ({ id: c.id, title: "", body: "", at: "never" })));
  setJ("state", rec.state);
  log.ms = Date.now() - t0;
  log.scheduled = Object.values(rec.state.planned).sort((a, b) => a.at - b.at)
    .map((p) => ({ at: p.at, t: p.t, kind: p.kind, title: p.title, body: p.body }));
  log.cancelled = rec.cancel.length;
  setJ("log", log);
  return log;
}

const handler = (fn) => (resolve, reject, args) => {
  Promise.resolve().then(() => fn(args || {})).then((r) => resolve(r ?? {}))
    .catch((ex) => { console.error("Tonight's Sky runner:", ex?.message || ex, ex?.stack || ""); reject(ex); });
};

addEventListener("check", handler(async (a) => ({ log: await check(a.why || "background") })));

addEventListener("config", handler(async (a) => {
  if (a.cfg) setJ("cfg", { ...cfgNow(), ...a.cfg });
  if (a.pos && Number.isFinite(a.pos.lat)) setJ("pos", { lat: a.pos.lat, lon: a.pos.lon, t: Date.now() / 1000, how: "app" });
  const out = { cfg: cfgNow() };
  if (a.run) out.log = await check("settings changed");
  return out;
}));

addEventListener("status", handler(async () => ({ cfg: cfgNow(), log: getJ("log"), pos: getJ("pos") })));

addEventListener("test", handler(async (a) => {
  const inSec = Math.max(0, +a.inSec || 0), at = Date.now() / 1000 + Math.max(3, inSec);
  const id = idOf(`test:${inSec ? "later" : "now"}`);
  const hm = (t) => { const d = new Date(t * 1000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  notify([{ id, at, title: inSec ? `Test alert, set for ${hm(at)}` : "Test alert",
    body: inSec ? `Scheduled at ${hm(Date.now() / 1000)} for ${hm(at)}: if this arrived with the screen off, timed alerts work.`
      : "Notifications from Tonight's Sky App work on this phone." }]);
  return { at: Math.round(at), id };
}));
