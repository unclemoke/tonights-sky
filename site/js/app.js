// Tonight's Sky: the page. Location and time on top; below, the round "tonight" display from the original round-screen version
// (big screens) or the same panels stacked (phones). All the astronomy runs in this browser; see online.js for what
// is fetched from where.
import * as A from "./astrocalc.js";
import * as Z from "./tz.js";
import * as O from "./online.js";
import * as SKY from "./sky.js";
import * as EV from "./events.js";
import * as DK from "./skydark.js";
import * as M from "./merit.js";
import * as HU from "./heads.js";
import * as CL from "./clouds.js";

const DEFAULT_PLACE = { lat: 34.1184, lon: -118.3004, name: "Griffith Observatory, Los Angeles", zone: "America/Los_Angeles",
  how: "default" };
const SKY_EVERY = 5 * 60e3, WX_EVERY = 15 * 60e3, KP_EVERY = 5 * 60e3, EV_EVERY = 10 * 60e3, CL_EVERY = 10 * 60e3;
const EV_AHEAD = 10 * 86400;      // launches, ISS, Starlink and comets: listed only for picked times up to this far ahead
const TIP_MS = 2500;
const ROUND_MIN = 640;                         // px: smaller viewports get the stacked layout
const rgbCss = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
const pad = (n) => String(n).padStart(2, "0");
const SVGNS = "http://www.w3.org/2000/svg";
// the prospects bars: band colours, dull to bright (3 bands use the 1st, 2nd and 4th); the band word wears a lighter tint
const BAND_ARC = ["#3a4350", "#4f6f9a", "#3f9a78", "#c9a64a"];
const bandIdx = (n, i) => (n === 3 ? [0, 1, 3][i] : i);
/** The line under the chart when a forecast failed to load: no connection (offline, or the request never got an
 *  answer) or what the source said. */
function loadFail(what, ex) {
  const msg = O.errText(ex);
  const net = !navigator.onLine || ex instanceof TypeError || /internet|fetch|network|timed? ?out|abort/i.test(msg);
  return net ? `${what} forecast unavailable (no internet?)` : `${what} forecast unavailable: ${msg}`;
}

const AURORA_GLOW = 0.12;          // the night chart's aurora shimmer: how much light it adds (screen blend, over the moonlight)

const PRISTINE = { zen: 0.005, card: { N: 0.005, E: 0.005, S: 0.005, W: 0.005 }, samples: {} };

// geometry of the night plot, in its own units (the round layout matches the original 1080 px round-screen design)
const GEO = {
  round: { W: 1080, ICON_X: 66, NAME_X: 90, PX0: 195, PX1: 1030, ROW_H: 38, TOP: 364 },
  col: { W: 620, ICON_X: 20, NAME_X: 42, PX0: 128, PX1: 606, ROW_H: 38, TOP: 0 },
};

function el(tag, attrs = {}, parent = null, text = null) {
  const svg = ["svg", "line", "rect", "path", "polygon", "text", "g", "circle", "ellipse", "defs", "radialGradient",
    "stop", "image", "title", "linearGradient", "animateTransform", "clipPath"].includes(tag);
  const n = svg ? document.createElementNS(SVGNS, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}

// ------------------------------------------------------------------ pictures
/** Shade a disc: phase angle i (0 = full), bright limb position angle chi (from up, towards the left = east). */
function shadeDisc(canvas, tex, color, iDeg, chiDeg, earthshine = 0.06) {
  const N = canvas.width, ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, N, N);
  if (tex) ctx.drawImage(tex, 0, 0, N, N);
  else { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(N / 2, N / 2, N / 2, 0, 2 * Math.PI); ctx.fill(); }
  const img = ctx.getImageData(0, 0, N, N), d = img.data;
  const i = iDeg * Math.PI / 180, chi = chiDeg * Math.PI / 180;
  const sx = Math.sin(i) * -Math.sin(chi), sy = Math.sin(i) * Math.cos(chi), sz = Math.cos(i);
  for (let py = 0; py < N; py++) {
    const y = 1 - (py + 0.5) / N * 2;
    for (let px = 0; px < N; px++) {
      const x = (px + 0.5) / N * 2 - 1, r2 = x * x + y * y, k = (py * N + px) * 4;
      if (r2 > 1) continue;
      const z = Math.sqrt(1 - r2), mu0 = x * sx + y * sy + z * sz;
      // Lommel-Seeliger (the Moon looks flat, not like a billiard ball), soft terminator, a little earthshine
      let b = mu0 > 0 ? 2 * mu0 / (mu0 + z + 1e-6) : 0;
      b = Math.min(1, b) * Math.min(1, Math.max(0, (mu0 + 0.02) / 0.07));
      b = Math.max(b, earthshine);
      d[k] *= b; d[k + 1] *= b; d[k + 2] *= b;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** small caricatures for the plot rows, drawn in a 34 x 34 box */
function rowIcon(id, parent, x, y, moonTex, phase) {
  const S = 34;
  if (id === "moon" || id === "venus") {
    const c = document.createElement("canvas");
    c.width = c.height = 68;
    const img = el("image", { x: x - S / 2, y: y - S / 2, width: S, height: S }, parent);
    const draw = () => {
      shadeDisc(c, id === "moon" ? moonTex : null, "#f4ecd2", phase?.phase_angle ?? 0, phase?.chi ?? 270, id === "moon" ? 0.1 : 0.12);
      img.setAttribute("href", c.toDataURL());
    };
    if (id === "moon" && moonTex && !(moonTex.complete && moonTex.naturalWidth)) moonTex.addEventListener("load", draw, { once: true });
    else draw();
    return;
  }
  if (id === "arm") { el("image", { x: x - S / 2, y: y - S / 2, width: S, height: S, href: "img/arm.png" }, parent); return; }
  const g = el("g", { transform: `translate(${x} ${y})` }, parent);
  if (id === "core") {
    const grad = `cg${Math.random().toString(36).slice(2, 7)}`;
    const rg = el("radialGradient", { id: grad }, el("defs", {}, g));
    el("stop", { offset: "0", "stop-color": "#fff6d8" }, rg);
    el("stop", { offset: ".35", "stop-color": "#e9c98a", "stop-opacity": ".9" }, rg);
    el("stop", { offset: "1", "stop-color": "#6a5a9a", "stop-opacity": "0" }, rg);
    el("ellipse", { cx: 0, cy: 0, rx: 17, ry: 7, fill: `url(#${grad})`, transform: "rotate(-25)" }, g);
    el("ellipse", { cx: 0, cy: 0, rx: 9, ry: 5.5, fill: `url(#${grad})`, transform: "rotate(-25)" }, g);
    el("path", { d: "M-15 5 Q0 -2 15 -6", stroke: "#2a1f1a", "stroke-width": 1.6, fill: "none", opacity: .8 }, g);
    for (const [sx, sy] of [[-13, -9], [10, 9], [14, -12], [-6, 12]]) el("circle", { cx: sx, cy: sy, r: 1, fill: "#fff" }, g);
  } else if (id === "mars") {
    el("circle", { r: 13, fill: "#c1440e" }, g);
    el("path", { d: "M-9 2 q5 -4 9 0 t8 1 l-2 4 q-6 2 -13 -1z", fill: "#7a2a0a", opacity: .7 }, g);
    el("ellipse", { cx: 0, cy: -11, rx: 5, ry: 2.2, fill: "#fff" }, g);
  } else if (id === "jupiter") {
    el("circle", { r: 15, fill: "#d8b48a" }, g);
    for (const [yy, w, c] of [[-7, 3, "#a5714a"], [-1, 2.5, "#b88a62"], [5, 3, "#a5714a"]]) {
      el("rect", { x: -15, y: yy, width: 30, height: w, fill: c }, g);
    }
    el("ellipse", { cx: 5, cy: 7, rx: 3.2, ry: 2, fill: "#c0392b" }, g);
    el("circle", { r: 15, fill: "none", stroke: "#000", "stroke-opacity": .25, "stroke-width": 1 }, g);
  } else if (id === "saturn") {
    el("ellipse", { rx: 18, ry: 5.5, fill: "none", stroke: "#cdb27a", "stroke-width": 3, transform: "rotate(-18)" }, g);
    el("circle", { r: 9.5, fill: "#e3c98d" }, g);
    el("rect", { x: -9, y: -2, width: 18, height: 2, fill: "#c4a46a" }, g);
    el("path", { d: "M-17.1 -0.4 A18 5.5 0 0 0 17.1 0.4", fill: "none", stroke: "#cdb27a", "stroke-width": 3, transform: "rotate(-18)" }, g);
  }
}

// ------------------------------------------------------------------ the app
class App {
  constructor() {
    this.place = null;
    this.tOff = 0;                 // picked time minus the real clock, seconds (0 = now)
    this.sky = null; this.wx = null; this.kp = null; this.ev = null; this.dark = null;
    this.merit = null; this.meritRun = 0;
    this.status = {};              // source -> "ok" | error text
    this.moonTex = new Image();
    this.moonTex.src = "img/moon.png";
    this.moonTex.addEventListener("load", () => this.drawMoon());
    this.stage = document.getElementById("stage");
    this.layout = null;
    this.bindControls();
    window.addEventListener("resize", () => this.fit());
    const introBtn = document.getElementById("intro-btn"), introMore = document.getElementById("intro-more");
    introBtn.addEventListener("click", () => {
      introMore.hidden = !introMore.hidden;
      introBtn.setAttribute("aria-expanded", String(!introMore.hidden));
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") this.closeModal(); });
    setInterval(() => this.tick(), 10e3);
    this.fit();
    this.start();
  }

  now() { return Date.now() / 1000 + this.tOff; }
  live() { return Math.abs(this.tOff) < 300; }
  zone() { return this.place?.zone || "UTC"; }

  // ---------------------------------------------------------------- where and when
  async start() {
    const q = new URLSearchParams(location.search);
    const t = q.get("t") ? Date.parse(q.get("t")) : NaN;
    if (Number.isFinite(t)) this.tOff = t / 1000 - Date.now() / 1000;
    const lat = parseFloat(q.get("lat")), lon = parseFloat(q.get("lon"));
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90) {
      await this.setPlace({ lat, lon, name: q.get("name") || "", how: "link" });
      return;
    }
    // something to show at once, then better guesses as they come: device location > internet address > default
    await this.setPlace({ ...DEFAULT_PLACE });
    const ipP = O.whereFromIP();
    let gotDevice = false;
    this.locate(true).then((ok) => { gotDevice = ok; });
    const ip = await ipP;
    if (ip && !gotDevice && this.place.how === "default") {
      await this.setPlace({ ...ip, how: "ip", zone: ip.tz && Z.validZone(ip.tz) ? ip.tz : null });
    }
  }

  /** Browser location services. quiet: on page load (a refusal just leaves the current place). */
  locate(quiet = false) {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        if (!quiet) this.locMsg("This browser has no location service.");
        resolve(false); return;
      }
      if (!quiet) this.locMsg("Asking your device…");
      navigator.geolocation.getCurrentPosition(async (p) => {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        await this.setPlace({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy,
          name: "", how: "device", zone: Z.validZone(zone) ? zone : null });
        this.closeLoc();
        resolve(true);
      }, (err) => {
        if (!quiet) {
          this.locMsg(err.code === 1 ? "Location permission was refused (the browser's site settings can change that)."
            : location.protocol !== "https:" && location.hostname !== "localhost"
              ? "Location needs the page served over https." : "Couldn't get a location from this device.");
        }
        resolve(false);
      }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60e3 });
    });
  }

  async setPlace(p) {
    p.lon = wrapLon(p.lon);
    if (!p.zone) {
      p.zone = await O.zoneFor(p.lat, p.lon);
      p.tzSource = p.zone ? "Open-Meteo lookup" : "longitude (offline guess)";
      if (!p.zone) p.zone = Z.nauticalZone(p.lon);
    } else p.tzSource ||= p.how === "device" ? "this browser" : p.how === "ip" ? "your connection" : "place";
    this.place = p;
    // for the Android app's Notifications panel (android-app/web/notify.js); nothing on the web listens
    window.tonightsSkyPlace = { lat: p.lat, lon: p.lon, name: p.name || "", how: p.how, zone: p.zone };
    window.dispatchEvent(new Event("tonightsskyplace"));
    this.drawPlace();
    this.sky = null; this.wx = null; this.kp = null; this.dark = null; this.merit = null; this.meritLp = null;
    this.clouds = null;
    this.refreshAll(true);
  }

  refreshAll(reload = false) {
    this.loadSky(); this.loadWx(); this.loadKp(); this.loadDark(); this.loadEvents(reload); this.loadClouds();
    (this.timers || []).forEach(clearInterval);
    this.timers = [
      setInterval(() => this.loadSky(), SKY_EVERY),
      setInterval(() => this.loadWx(), WX_EVERY),
      setInterval(() => this.loadKp(), KP_EVERY),
      setInterval(() => this.loadEvents(false), EV_EVERY),
      setInterval(() => this.loadClouds(), CL_EVERY),
    ];
  }

  setTime(tUnix) {
    this.tOff = tUnix == null ? 0 : tUnix - Date.now() / 1000;
    this.drawTime();
    this.sky = null; this.merit = null;
    this.drawMerit();
    this.refreshAll(false);
  }

  // ---------------------------------------------------------------- controls (the bar on top, the location dialog)
  bindControls() {
    const $ = (id) => document.getElementById(id);
    this.ui = { place: $("place"), placeSub: $("place-sub"), when: $("when"), whenSub: $("when-sub"), dt: $("dt"),
      dlg: $("locdlg"), msg: $("locmsg"), q: $("locq"), res: $("locres"), lat: $("loclat"), lon: $("loclon"),
      status: $("status") };
    $("place-btn").addEventListener("click", () => this.openLoc());
    $("now-btn").addEventListener("click", () => this.setTime(null));
    $("prev-btn").addEventListener("click", () => this.setTime(this.now() - 86400));
    $("next-btn").addEventListener("click", () => this.setTime(this.now() + 86400));
    this.ui.dt.addEventListener("change", () => {
      const m = /^(\d+)-(\d+)-(\d+)T(\d+):(\d+)/.exec(this.ui.dt.value);
      if (m) this.setTime(Z.localTime(+m[1], +m[2], +m[3], +m[4], +m[5], this.zone()));
    });
    $("loc-device").addEventListener("click", () => this.locate(false));
    $("loc-close").addEventListener("click", () => this.closeLoc());
    $("locform").addEventListener("submit", (e) => { e.preventDefault(); this.search(); });
    $("llform").addEventListener("submit", (e) => {
      e.preventDefault();
      const lat = parseFloat(this.ui.lat.value), lon = parseFloat(this.ui.lon.value);
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 360)) { this.locMsg("Latitude −90…90, longitude −180…180 (west negative)."); return; }
      this.setPlace({ lat, lon, name: "", how: "typed" });
      this.closeLoc();
    });
    $("loc-map").addEventListener("click", () => this.pickOnMap());
    for (const k of ["loclat", "loclon"]) $(k).addEventListener("input", () => $("loc-use").classList.add("ready"));
  }

  openLoc() {
    const u = this.ui;
    u.msg.textContent = "";
    u.res.innerHTML = "";
    u.lat.value = this.place ? this.place.lat.toFixed(4) : "";
    u.lon.value = this.place ? this.place.lon.toFixed(4) : "";
    document.getElementById("loc-use").classList.remove("ready");
    if (typeof u.dlg.showModal === "function") u.dlg.showModal(); else u.dlg.setAttribute("open", "");
    u.q.focus();
  }
  closeLoc() { const d = this.ui.dlg; if (d.open) { if (d.close) d.close(); else d.removeAttribute("open"); } }
  locMsg(s) { this.ui.msg.textContent = s; }

  async search() {
    const q = this.ui.q.value.trim();
    if (!q) return;
    this.locMsg("Searching…");
    this.ui.res.innerHTML = "";
    try {
      const rs = await O.geocode(q);
      this.locMsg(rs.length ? "" : "Nothing found. Try a town name, or type a latitude / longitude below.");
      for (const r of rs) {
        const b = el("button", { type: "button", class: "res" }, this.ui.res, r.name);
        el("span", {}, b, ` ${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}`);
        b.addEventListener("click", () => {
          this.setPlace({ lat: r.lat, lon: r.lon, name: r.name, how: "search", zone: r.tz && Z.validZone(r.tz) ? r.tz : null });
          this.closeLoc();
        });
      }
    } catch (ex) { this.locMsg(`Place search: ${O.errText(ex)}. You can still type a latitude / longitude.`); }
  }

  async pickOnMap() {
    const box = document.getElementById("locmapbox");
    box.hidden = false;
    this.locMsg("Loading the map…");
    try {
      await loadLeaflet();
    } catch { this.locMsg("The map couldn't load (offline?). Type a latitude / longitude instead."); return; }
    this.locMsg("Tap the map to choose a spot.");
    const L = window.L;
    if (!this.lmap) {
      this.lmap = L.map(box, { worldCopyJump: true }).setView([this.place.lat, this.place.lon], 6);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 12,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(this.lmap);
      this.lmap.on("click", (e) => {
        const { lat, lng } = e.latlng;
        this.ui.lat.value = lat.toFixed(4);
        this.ui.lon.value = wrapLon(lng).toFixed(4);
        if (this.lmark) this.lmark.setLatLng(e.latlng); else this.lmark = L.marker(e.latlng).addTo(this.lmap);
        document.getElementById("loc-use").classList.add("ready");
        this.locMsg("Press “Use 📍” to look from there.");
      });
    } else {
      this.lmap.setView([this.place.lat, this.place.lon], this.lmap.getZoom());
      setTimeout(() => this.lmap.invalidateSize(), 50);
    }
  }

  drawPlace() {
    const p = this.place, u = this.ui;
    const ll = `${Math.abs(p.lat).toFixed(2)}° ${p.lat >= 0 ? "N" : "S"}, ${Math.abs(p.lon).toFixed(2)}° ${p.lon >= 0 ? "E" : "W"}`;
    u.place.textContent = p.name || ll;
    const how = { device: `your device${p.acc ? `, ±${p.acc < 1000 ? Math.round(p.acc) + " m" : (p.acc / 1000).toFixed(0) + " km"}` : ""}`,
      ip: "approximate, from your internet connection", default: "default: tap to change", search: "place search",
      typed: "typed in", link: "from the link" }[p.how] || "";
    u.placeSub.textContent = [p.name ? ll : "", how].filter(Boolean).join(" · ");
    this.drawTime();
  }

  drawTime() {
    const u = this.ui, z = this.zone(), t = this.now();
    const info = Z.tzInfo(z, t, this.place?.tzSource);
    const pp = Z.parts(t, z);
    u.when.textContent = this.live() ? "Now" : "Picked time";
    u.whenSub.textContent = `${info.abbr || info.utc} · ${z}`
      + (this.place?.tzSource && !["this browser", "place"].includes(this.place.tzSource) ? ` (${this.place.tzSource})` : "");
    if (document.activeElement !== u.dt) u.dt.value = `${pp.y}-${pad(pp.mo)}-${pad(pp.d)}T${pad(pp.h)}:${pad(pp.mi)}`;
    document.getElementById("now-btn").classList.toggle("on", this.live());
  }

  // ---------------------------------------------------------------- layout: round (scaled 1080 px design) or stacked
  fit() {
    const wrap = document.getElementById("stage-wrap");
    const bar = document.getElementById("bar").getBoundingClientRect();
    const foot = document.querySelector("footer").getBoundingClientRect().height;
    // The title block counts without its "What's on the page" part: opening that just scrolls the page.
    const more = document.getElementById("intro-more");
    const intro = document.getElementById("intro").getBoundingClientRect().height - (more.hidden ? 0 : more.getBoundingClientRect().height);
    const availW = document.documentElement.clientWidth - 16, availH = window.innerHeight - intro - bar.height - foot - 14;
    const side = Math.min(availW, availH);
    const layout = side >= ROUND_MIN || (availW >= ROUND_MIN && availH >= 560) ? "round" : "col";
    if (layout === "round") {
      const s = Math.min(availW, Math.max(availH, 560)) / 1080;
      this.stage.style.transform = `scale(${s})`;
      wrap.style.height = `${1080 * s}px`;
      wrap.style.width = `${1080 * s}px`;
    } else {
      this.stage.style.transform = "";
      wrap.style.height = ""; wrap.style.width = "";
    }
    if (layout !== this.layout) {
      this.layout = layout;
      this.build();
    }
  }

  build() {
    const r = this.stage;
    r.className = `astro ${this.layout}`;
    r.innerHTML = "";
    if (this.layout === "round") el("div", { class: "ring" }, r);
    this.top = el("div", { class: "top" }, r);
    this.phaseTxt = el("div", { class: "phase-txt" }, this.top);
    this.rsL = el("div", { class: "rs left" }, this.top);
    this.moonBox = el("div", { class: "moonpic" }, this.top);
    this.rsR = el("div", { class: "rs right" }, this.top);
    this.gL = el("div", { class: "gauges left", role: "button", tabindex: "0" }, this.top);
    this.gR = el("div", { class: "gauges right", role: "button", tabindex: "0" }, this.top);
    this.heads = el("div", { class: "heads" }, this.top);
    this.heads.addEventListener("click", (e) => {        // a tap shows the tip (hover shows it as a title too)
      const b = e.target.closest(".hi");
      if (!b) return;
      const tip = this.heads.querySelector(".htip");
      tip.textContent = b.dataset.tip;
      tip.hidden = false;
      clearTimeout(this.headT);
      this.headT = setTimeout(() => { tip.hidden = true; }, TIP_MS * 1.6);
    });
    for (const g of [this.gL, this.gR]) {
      g.addEventListener("click", () => this.openMerit());
      g.addEventListener("keydown", (e) => { if (e.key === "Enter") this.openMerit(); });
    }
    this.plotBox = el("div", { class: "plotbox" }, r);
    this.lower = el("div", { class: "lower" }, r);
    this.wxBox = el("div", { class: "wx" }, this.lower);
    this.evCol = el("div", { class: "evcol" }, this.lower);
    this.evHead = el("div", { class: "evhead" }, this.evCol);
    this.evBox = el("div", { class: "ev" }, this.evCol);
    this.cloudBox = el("div", { class: "clouds", role: "button", tabindex: "0", title: "Clouds now: tap for the satellite map" }, this.evCol);
    this.cloudBox.addEventListener("click", () => this.openClouds());
    this.cloudBox.addEventListener("keydown", (e) => { if (e.key === "Enter") this.openClouds(); });
    this.darkBox = el("div", { class: "skydark", role: "button", tabindex: "0", title: "Sky darkness: tap for the map" }, this.evCol);
    this.darkBox.addEventListener("click", () => this.openDark());
    this.darkBox.addEventListener("keydown", (e) => { if (e.key === "Enter") this.openDark(); });
    this.modal = el("div", { class: "modal", hidden: "" }, this.layout === "round" ? r : document.body);
    document.querySelectorAll("body > .modal").forEach((m) => { if (m !== this.modal) m.remove(); });
    this.evBox.addEventListener("click", (e) => {
      const row = e.target.closest(".row[data-id]");
      if (row) this.openEvent(row.dataset.id);
    });
    this.drawMoon(); this.drawRS(); this.drawPlot(); this.drawWx(); this.drawEvents(); this.drawClouds(); this.drawDark(); this.drawMerit();
  }

  // ---------------------------------------------------------------- data
  async loadSky() {
    if (!this.place) return;
    const { lat, lon } = this.place;
    await new Promise((r) => setTimeout(r, 0));          // let the page paint first
    try {
      this.sky = SKY.sky(lat, lon, this.now(), this.zone(), this.place.tzSource);
    } catch (ex) {
      console.error(ex);
      this.phaseTxt.textContent = "sky: error";
      return;
    }
    this.drawMoon(); this.drawRS(); this.drawPlot(); this.drawTime();
    this.queueMerit();
  }

  night() { return this.sky?.night ?? SKY.night(this.place.lat, this.place.lon, this.now(), this.zone()); }

  async loadWx() {
    if (!this.place) return;
    const p = this.place, now = this.now(), real = Date.now() / 1000;
    if (now < real - 3600 || now > real + 6.5 * 86400) {
      this.wx = { ok: false, error: "WX forecast not available for this date" };
    } else {
      try {
        this.wx = { ok: true, data: await O.weather(p.lat, p.lon, now, this.night()) };
        this.status.weather = this.wx.data.office;
      } catch (ex) { this.wx = { ok: false, error: loadFail("WX", ex) }; this.status.weather = O.errText(ex); }
    }
    if (p === this.place) this.drawWx();
    this.drawStatus();
    this.queueMerit();
  }

  async loadKp() {
    if (!this.place) return;
    const p = this.place, now = this.now(), real = Date.now() / 1000;
    if (now < real - 3600 || now > real + 3 * 86400) this.kp = { ok: false, error: "Kp forecast not available for this date" };
    else {
      try {
        this.kp = { ok: true, data: await O.space(p.lat, p.lon, now, this.night(), this.live()) };
        this.status.kp = "ok";
      } catch (ex) { this.kp = { ok: false, error: loadFail("Kp", ex) }; this.status.kp = O.errText(ex); }
    }
    // aurora now (OVATION and the solar wind): only for the present
    this.aur = null;
    if (this.live()) {
      try { this.aur = { ok: true, data: await O.auroraNow(p.lat, p.lon) }; } catch (ex) { this.aur = { ok: false, error: O.errText(ex) }; }
    }
    if (p === this.place) { this.drawWx(); this.drawPlotFx(); }
    this.drawStatus();
    this.queueMerit();
  }

  async loadDark() {
    if (!this.place) return;
    const p = this.place;
    try { this.dark = { ok: true, data: await DK.here(p.lat, p.lon, { sourceId: this.darkSrc }) }; }
    catch (ex) { this.dark = { ok: false, error: String(ex.message || ex) }; }
    if (p === this.place) this.drawDark();
  }

  /** The latest satellite picture's time and a small piece of it around the place (CL_EVERY). */
  async loadClouds() {
    if (!this.place) return;
    const p = this.place, sat = CL.satFor(p.lat, p.lon);
    if (!sat) { this.clouds = { ok: false, error: "no satellite view here" }; this.drawClouds(); return; }
    try {
      const layer = sat.color || sat.ir, ts = await CL.times(layer), t = ts[ts.length - 1];
      const z = 6, thumb = await CL.picture(layer, ts.slice(-3).reverse(), p.lat, p.lon, z, 128, 64);
      this.clouds = { ok: true, sat, t, thumb };
    } catch (ex) { this.clouds = { ok: false, error: O.errText(ex) }; }
    if (p === this.place) this.drawClouds();
  }

  async loadEvents(reload) {
    if (!this.place) return;
    const p = this.place, now = this.now(), real = Date.now() / 1000;
    // Launches, ISS passes, Starlink trains and the comet list are only forecast from now to EV_AHEAD ahead;
    // eclipses and meteor showers work for any date.
    const near = now >= real - 3600 && now <= real + EV_AHEAD;
    const data = {};
    if (!near) {
      for (const k of ["launches", "comets", "iss", "starlink"]) this.status[k] = "next 10 days only";
      this.ev = { events: EV.events(p.lat, p.lon, now, this.zone(), this.night(), data, this.live()), near, data };
      this.drawEvents(); this.drawPlotEvents(); this.drawPlotFx(); this.drawStatus(); this.queueMerit();
      return;
    }
    const get = async (name, fn) => {
      try { data[name] = await fn(); this.status[name] = "ok"; }
      catch (ex) { this.status[name] = O.errText(ex); }
    };
    const sites = O.sitesNear(p.lat, p.lon);
    await Promise.all([
      sites.length ? get("launches", () => O.launches(sites, reload)) : (this.status.launches = "no launch site nearby", null),
      get("comets", () => O.comets()),
      get("iss", () => O.iss()),
      get("slLaunches", () => O.starlinkLaunches(real)),
    ]);
    if (data.comets) this.status.comets = data.comets.via;
    data.trains = await this.trains(data.slLaunches || [], real);
    if (p !== this.place) return;
    try {
      this.ev = { events: EV.events(p.lat, p.lon, now, this.zone(), this.night(), data, this.live()), near, data };
    } catch (ex) {
      console.error(ex);
      this.ev = { events: [], error: "error", near, data };
    }
    this.drawEvents();
    this.drawPlotEvents();
    this.drawPlotFx();
    this.drawStatus();
    this.queueMerit();
  }

  /** Fresh Starlink trains: SpaceX's ephemerides are only fetched for 4 days after a Starlink launch. */
  async trains(slLaunches, real) {
    const fresh = slLaunches.filter((L) => real - L.t > 2700 && real - L.t < 4 * 86400);
    if (!fresh.length) {
      this.status.starlink = this.status.slLaunches && this.status.slLaunches !== "ok" ? this.status.slLaunches : "no recent launch";
      return [];
    }
    const c = O.load("trains");
    if (c && real - c.t < 4 * 3600) return c.trains;
    if (c?.failT && real - c.failT < 7500) return c.trains || [];
    try {
      const recs = await O.starlinkSupGP();
      const trains = EV.findTrains(recs, real).map((tr) => ({ ...tr, members: tr.members.slice(0, 30) }));
      O.save("trains", { t: real, trains });
      this.status.starlink = "ok";
      return trains;
    } catch (ex) {
      O.save("trains", { ...(c || {}), failT: real });
      this.status.starlink = O.errText(ex);
      return c?.trains || [];
    }
  }

  tick() {
    const now = this.now();
    if (this.sky) {
      const ts = ["sun", "moon"].flatMap((b) => ["rise", "set"].map((k) => this.sky[b]?.[k]?.t)).filter(Boolean);
      if (ts.some((t) => t < now) || (this.sky.night && now > this.sky.night.end)) { this.loadSky(); return; }
    }
    this.drawRS(); this.drawNow(); this.drawEvents(); this.drawTime();
  }

  hhmm(t) { return Z.hhmm(t, this.zone()); }

  // ---------------------------------------------------------------- top: the Moon and the rise / set lines
  drawMoon() {
    const s = this.sky;
    if (!s || !this.moonBox) return;
    this.moonBox.innerHTML = "";
    const cv = el("canvas", { width: 200, height: 200 }, this.moonBox);
    if (this.moonTex.complete && this.moonTex.naturalWidth) shadeDisc(cv, this.moonTex, null, s.moon.phase_angle, s.moon.chi, 0.07);
    this.phaseTxt.textContent = `${Math.round(s.moon.illum * 100)}% lit, ${s.moon.waxing ? "waxing" : "waning"}`;
  }

  drawRS() {
    const s = this.sky;
    if (!s || !this.rsL) return;
    const now = this.now();
    const line = (label, e) => {
      if (!e) return `<div><span class="k">${label}:</span> <span class="none">none in 48 h</span></div>`;
      const m = Math.max(0, Math.round((e.t - now) / 60));
      return `<div><span class="k">${label}:</span> ${e.hhmm} <span class="cd">(-${Math.floor(m / 60)}:${pad(m % 60)})</span>`
        + ` <span class="az">${e.az}°</span></div>`;
    };
    const two = (b) => [[b.rise, "RISE"], [b.set, "SET"]].sort((a, c) => (a[0]?.t ?? 9e12) - (c[0]?.t ?? 9e12))
      .map(([e, l]) => line(l, e)).join("");
    this.rsL.innerHTML = `<div class="hd">MOON</div>${two(s.moon)}`;
    this.rsR.innerHTML = `<div class="hd">SUN</div>${two(s.sun)}`;
  }

  // ---------------------------------------------------------------- the night plot
  drawPlot() {
    const box = this.plotBox;
    if (!box) return;
    box.innerHTML = "";
    const s = this.sky, n = s?.night, G = GEO[this.layout];
    if (!s) return;
    if (!n) { el("div", { class: "nonight" }, box, "No sunset-to-sunrise night here today"); return; }
    const rows = n.rows, H = rows.length * G.ROW_H, Wp = G.PX1 - G.PX0;
    const X = (t) => G.PX0 + (t - n.start) / (n.end - n.start) * Wp;
    this.plotX = X;
    const totalH = H + 48;
    const svg = el("svg", { class: "plot", viewBox: `0 -10 ${G.W} ${totalH + 10}`, preserveAspectRatio: "xMidYMin meet" }, box);
    if (this.layout === "round") Object.assign(svg.style, { left: "0px", top: `${G.TOP - 10}px`, width: `${G.W}px`, height: `${totalH + 10}px` });

    // background: sky colour from the Sun's altitude; then the aurora / meteor layer; then moonlight over both (grey,
    // phase only, ramped at rise / set: white at the alpha that gives that grey over black)
    const cv = document.createElement("canvas"), mv = document.createElement("canvas");
    cv.width = mv.width = Wp; cv.height = mv.height = 1;
    const ctx = cv.getContext("2d"), img = ctx.createImageData(Wp, 1);
    const mctx = mv.getContext("2d"), mimg = mctx.createImageData(Wp, 1);
    const day = [74, 123, 183], deep = [10, 31, 92];
    const lerp = (a, b, f) => a.map((v, k) => v + (b[k] - v) * f);
    for (let px = 0; px < Wp; px++) {
      const t = n.start + (px + 0.5) / Wp * (n.end - n.start);
      const fi = (t - n.t0) / n.step, i = Math.min(n.n - 2, Math.max(0, Math.floor(fi))), f = fi - i;
      const alt = n.sun_alt[i] + (n.sun_alt[i + 1] - n.sun_alt[i]) * f;
      const ml = n.moonlight[i] + (n.moonlight[i + 1] - n.moonlight[i]) * f;
      let c = alt >= -0.833 ? day : alt >= -9 ? lerp(day, deep, (-0.833 - alt) / (9 - 0.833))
        : alt >= -18 ? lerp(deep, [0, 0, 0], (-9 - alt) / 9) : [0, 0, 0];
      const g = 255 * n.full_grey * Math.pow(Math.max(0, ml), 1 / 2.2);
      img.data.set([c[0], c[1], c[2], 255], px * 4);
      mimg.data.set([255, 255, 255, Math.round(g)], px * 4);
    }
    ctx.putImageData(img, 0, 0);
    mctx.putImageData(mimg, 0, 0);
    el("image", { x: G.PX0, y: 0, width: Wp, height: H, preserveAspectRatio: "none", href: cv.toDataURL() }, svg);
    this.plotFx = el("g", {}, svg);                // aurora shimmer / meteors (drawPlotFx), under the moonlight
    el("image", { x: G.PX0, y: 0, width: Wp, height: H, preserveAspectRatio: "none", href: mv.toDataURL() }, svg);
    this.plotAur = el("g", {}, svg);               // the aurora: over the moonlight, added light (screen), so it reads the same anywhere

    const vline = (t, attrs) => { if (t == null) return; const x = X(t); el("line", { x1: x, y1: 0, x2: x, y2: H, ...attrs }, svg); };
    for (const k of ["nau_eve", "nau_morn"]) vline(n[k]?.t, { stroke: "#6f8fc8", "stroke-width": 1.5, "stroke-dasharray": "5 5", opacity: .8 });
    for (const k of ["ast_eve", "ast_morn"]) vline(n[k]?.t, { stroke: "#8fa3c8", "stroke-width": 2, opacity: .8 });
    for (const h of n.hours) vline(h.t, { stroke: "#3a4654", "stroke-width": 1.5 });
    el("rect", { x: G.PX0, y: 0, width: Wp, height: H, fill: "none", stroke: "#2a3440", "stroke-width": 2 }, svg);
    this.plotEvLines = el("g", {}, svg);           // launches / passes: lines under the rows, icons over them
    this.plotEvIcons = null;

    rows.forEach((r, k) => {
      const yc = k * G.ROW_H + G.ROW_H / 2;
      if (k) el("line", { x1: G.PX0, y1: k * G.ROW_H, x2: G.PX1, y2: k * G.ROW_H, stroke: "#ffffff", "stroke-opacity": .07 }, svg);
      rowIcon(r.id, svg, G.ICON_X, yc, this.moonTex, r.phase);
      el("text", { x: G.NAME_X, y: yc + 8, class: "rowname", fill: r.vis10 ? "#e8eef5" : "#4a5666" }, svg, r.name);
      for (const g of r.segs) el("line", { x1: X(g.t0), y1: yc, x2: X(g.t1), y2: yc, stroke: "#d6dee8", "stroke-width": 4 }, svg);
      if (r.id === "core" || r.id === "arm" || r.cres) {   // heavy red: the core, dark and Moon-free; lighter orange: the arm, likewise, and a helpful crescent
        const [col, w] = r.id === "core" ? ["#ff2a2a", 11] : ["#ff8c1a", 7];
        for (const [a, b] of r.dark || r.cres || []) {
          el("line", { x1: X(a), y1: yc, x2: X(b), y2: yc, stroke: col, "stroke-width": w, "stroke-linecap": "round" }, svg);
        }
      }
      for (const g of r.segs) {          // sideways-D rise / set markers: flat side on the event, bulge into the segment
        if (g.rise) { const x = X(g.t0); el("path", { d: `M ${x} ${yc - 10} A 10 10 0 0 1 ${x} ${yc + 10} Z`, fill: "#ffb000" }, svg); }
        if (g.set) { const x = X(g.t1); el("path", { d: `M ${x} ${yc - 10} A 10 10 0 0 0 ${x} ${yc + 10} Z`, fill: "#ffb000" }, svg); }
      }
      if (r.apex) {
        const x = X(r.apex.t);
        el("polygon", { points: `${x},${yc - 19} ${x - 8},${yc - 7} ${x + 8},${yc - 7}`, fill: "#3ad1ff" }, svg);
      }
    });

    // labels below: sunset / sunrise / astronomical thresholds as HH:MM, then whatever hour ticks fit
    const placed = [];
    const label = (t, text, anchor, color) => {
      if (t == null) return;
      const x = X(t), w = text.length * 11.5;
      const lo = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
      if (placed.some(([a, b]) => lo < b + 8 && lo + w > a - 8)) return;
      placed.push([lo, lo + w]);
      el("text", { x, y: H + 28, "text-anchor": anchor, class: "tick", fill: color }, svg, text);
    };
    label(n.sunset.t, n.sunset.hhmm, "start", "#ffb000");
    label(n.sunrise.t, n.sunrise.hhmm, "end", "#ffb000");
    label(n.ast_eve?.t, n.ast_eve?.hhmm, "middle", "#8fa3c8");
    label(n.ast_morn?.t, n.ast_morn?.hhmm, "middle", "#8fa3c8");
    for (const h of n.hours) label(h.t, h.label, "middle", "#6b7a8c");

    this.plotEvIcons = el("g", {}, svg);
    this.plotGeo = { X, H, G, n };
    this.drawPlotEvents();
    this.drawPlotFx();
    this.nowLine = el("line", { x1: 0, y1: -6, x2: 0, y2: H + 6, stroke: "#ffd400", "stroke-width": 3, visibility: "hidden" }, svg);
    this.drawNow();

    // touch / hover a row: az / el at that time
    this.tip = el("div", { class: "tip", hidden: "" }, box);
    svg.style.pointerEvents = "auto";
    svg.addEventListener("pointerdown", (ev) => this.showTip(ev, svg, G, H));
  }

  /** Behind the chart: a faint aurora shimmer (the Kp bar's colors, added as light over the moonlight: AURORA_GLOW) across the dark part of
   *  the night when the aurora should reach overhead here (Kp forecast for the night at least what puts the oval's edge
   *  over this magnetic latitude); and a meteor about once a minute in the dark during a meteor shower.
   *  ?fx=aurora,meteors shows them anyway (a preview). */
  drawPlotFx() {
    const g = this.plotGeo, F = this.plotFx, AU = this.plotAur;
    if (!g || !F?.isConnected || !AU) return;
    F.innerHTML = ""; AU.innerHTML = "";
    clearTimeout(this.meteorT);
    const { X, H, G, n } = g;
    const force = (new URLSearchParams(location.search).get("fx") || "").split(",");
    const t0 = n.nau_eve?.t ?? n.start, t1 = n.nau_morn?.t ?? n.end;     // from nautical dusk to nautical dawn
    if (!(t1 > t0)) return;
    const x0 = X(t0), x1 = X(t1);
    const k = this.kp?.ok ? this.kp.data : null;             // Kp forecast for the night shown (the next 3 nights)
    const overhead = k && k.mag_lat != null && (k.kp_max_tonight ?? 0) >= (66.5 - Math.abs(k.mag_lat)) / 2.05;
    if (force.includes("aurora") || overhead) {
      const id = `aur${Math.random().toString(36).slice(2, 7)}`;
      const defs = el("defs", {}, AU);
      const lg = el("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: 0, y1: 0, x2: 1300, y2: 0, spreadMethod: "repeat" }, defs);
      ["#f00", "#f80", "#ff0", "#0f0", "#0ff", "#00f", "#f0f", "#f00"].forEach((c, i, a) => el("stop", { offset: i / (a.length - 1), "stop-color": c }, lg));
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        el("animateTransform", { attributeName: "gradientTransform", type: "translate", from: "0 0", to: "1300 0", dur: "1.05s", repeatCount: "indefinite" }, lg);
      }
      el("rect", { x: x0, y: 0, width: x1 - x0, height: H, fill: `url(#${id})`, opacity: AURORA_GLOW, style: "mix-blend-mode: screen" }, AU);
    }
    const shower = (this.ev?.events || []).some((e) => e.kind === "shower");
    if (force.includes("meteors") || shower) {
      const clip = `mcl${Math.random().toString(36).slice(2, 7)}`;
      el("rect", { x: x0, y: 0, width: x1 - x0, height: H }, el("clipPath", { id: clip }, el("defs", {}, F)));
      const layer = el("g", { "clip-path": `url(#${clip})` }, F);
      const one = () => {
        if (!layer.isConnected) return;
        const len = 70 + Math.random() * 90, ang = (20 + Math.random() * 35) * Math.PI / 180, dir = Math.random() < .5 ? -1 : 1;
        const xa = x0 + Math.random() * (x1 - x0), ya = Math.random() * H * 0.6;
        const xb = xa + dir * len * Math.cos(ang), yb = ya + len * Math.sin(ang);
        const m = el("line", { x1: xa, y1: ya, x2: xb, y2: yb, class: "meteor", "stroke-dasharray": `${len} ${len}`,
          "stroke-dashoffset": len }, layer);
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {       // drawn in head first, then the tail fades
          this.meteorAnim = m.animate([{ strokeDashoffset: len, opacity: 1 }, { strokeDashoffset: 0, opacity: 1, offset: .45 },
            { strokeDashoffset: -len, opacity: 0 }], { duration: 1100, easing: "ease-out", fill: "forwards" });
        }
        setTimeout(() => m.remove(), 1300);
        this.meteorT = setTimeout(one, (force.includes("meteors") ? 4 : 40) * 1000 + Math.random() * 40000 * (force.includes("meteors") ? 0.1 : 1));
      };
      this.meteorT = setTimeout(one, 1500 + Math.random() * 4000);
    }
  }

  /** Launches, ISS passes and Starlink trains during the night: a thin vertical line at the time, and a small rocket or
   *  satellite in a gap between two rows (clear of the rise / set marks and the highest-point triangles, and of each
   *  other). Redrawn when the events arrive. */
  drawPlotEvents() {
    const g = this.plotGeo, L = this.plotEvLines, I = this.plotEvIcons;
    if (!g || !L?.isConnected || !I) return;
    L.innerHTML = ""; I.innerHTML = "";
    const { X, H, G, n } = g, R = G.ROW_H;
    // the whole night's, from sunset (the events list leaves out what's over by the time shown)
    if (this.ev && this.ev.chartFor !== n.start) {
      try {
        this.ev.chart = this.ev.near ? EV.events(this.place.lat, this.place.lon, n.start - 60, this.zone(), n, this.ev.data, this.live()) : [];
      } catch (ex) { console.warn("chart events", ex); this.ev.chart = []; }
      this.ev.chartFor = n.start;
    }
    const evs = (this.ev?.chart || []).filter((e) => ["launch", "iss", "train"].includes(e.kind) && e.timed
      && e.start >= n.start && e.start <= n.end).sort((a, b) => a.start - b.start);
    const taken = [];                                  // [x, gap] of icons placed
    // what sits near each gap k (between row k-1 and row k): row k's highest-point triangle and either row's rise / set marks
    const busy = (k, x) => {
      const near = (t) => t != null && Math.abs(X(t) - x) < 16;
      const a = n.rows[k], b = n.rows[k - 1];
      return near(a?.apex?.t) || [a, b].some((r) => r?.segs.some((sg) => (sg.rise && near(sg.t0)) || (sg.set && near(sg.t1))));
    };
    for (const e of evs) {
      const x = X(e.start), rocket = e.kind === "launch";
      const col = rocket ? "#ff9d5c" : "#7fdcff";
      el("line", { x1: x, y1: 0, x2: x, y2: H, stroke: col, "stroke-width": 1.5, "stroke-dasharray": "3 4", opacity: .85 }, L);
      let gap = null;
      for (let k = 1; k < n.rows.length && gap == null; k++) {
        if (!busy(k, x) && !taken.some(([tx, tk]) => tk === k && Math.abs(tx - x) < 20)) gap = k;
      }
      if (gap == null) continue;
      taken.push([x, gap]);
      const gi = el("g", { transform: `translate(${x} ${gap * R})`, class: "evmark" }, I);
      el("title", {}, gi, `${e.title} ${this.hhmm(e.start)}`);
      el("circle", { r: 10, fill: "#000", stroke: col, "stroke-width": 1.2 }, gi);
      el("path", { d: rocket
        ? "M0 -7 C3 -4.5 3.4 -1 3 3 L4.6 5.6 L1.6 4.6 L0 6.5 L-1.6 4.6 L-4.6 5.6 L-3 3 C-3.4 -1 -3 -4.5 0 -7 Z"
        : "M-2.2 -2.2 H2.2 V2.2 H-2.2 Z M-7.5 -1.6 H-3.6 V1.6 H-7.5 Z M3.6 -1.6 H7.5 V1.6 H3.6 Z M-3.6 0 H3.6 M0 -2.2 V-4.6",
      fill: rocket ? col : "none", stroke: col, "stroke-width": rocket ? 0 : 1.3, "stroke-linejoin": "round" }, gi);
    }
  }

  drawNow() {
    const n = this.sky?.night;
    if (!n || !this.nowLine?.isConnected) return;
    const now = this.now(), on = now >= n.start && now <= n.end;
    this.nowLine.setAttribute("visibility", on ? "visible" : "hidden");
    if (on) { const x = this.plotX(now); this.nowLine.setAttribute("x1", x); this.nowLine.setAttribute("x2", x); }
  }

  showTip(ev, svg, G, H) {
    const n = this.sky.night;
    const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const k = Math.floor(pt.y / G.ROW_H);
    if (k < 0 || k >= n.rows.length || pt.y > H) return;
    const r = n.rows[k];
    const t = n.start + (Math.min(G.PX1, Math.max(G.PX0, pt.x)) - G.PX0) / (G.PX1 - G.PX0) * (n.end - n.start);
    const i = Math.min(n.n - 1, Math.max(0, Math.round((t - n.t0) / n.step)));
    this.tip.innerHTML = `<b>${r.name}</b> ${this.hhmm(t)} &nbsp;az ${Math.round(r.az[i])}° &nbsp;el ${Math.round(r.alt[i])}°`;
    this.tip.hidden = false;
    const fx = Math.min(G.PX1 - 260, Math.max(G.PX0, pt.x - 120)) / G.W;
    const fy = (k * G.ROW_H - 46 + 10) / (H + 58);
    this.tip.style.left = `${fx * 100}%`;
    this.tip.style.top = this.layout === "round" ? `${G.TOP - 10 + k * G.ROW_H - 46}px` : `${Math.max(0, fy) * 100}%`;
    clearTimeout(this.tipT);
    this.tipT = setTimeout(() => { this.tip.hidden = true; }, TIP_MS);
  }

  // ---------------------------------------------------------------- weather and Kp
  drawWx() {
    if (!this.wxBox) return;
    const w = this.wx, k = this.kp;
    const f = (v, d = 0) => (v == null || Number.isNaN(v) ? "--" : Number(v).toFixed(d));
    const kv = (key, val, unit = "") => `<span class="k">${key}</span><span class="v">${val}</span>${unit ? `<span class="u">${unit}</span>` : ""}`;
    const line = (...parts) => `<div>${parts.join('<span class="gap"></span>')}</div>`;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    let h = "";
    if (!w) h += '<div class="err">forecast: loading…</div>';
    else if (!w.ok) h += `<div class="err">${esc(w.error)}</div>`;
    else {
      const d = w.data;
      h += `<div class="when">${esc(d.office || "")} · clouds, rain, wind ${esc(d.when)}</div>`;
      h += line(kv("Night low", f(d.low_f), "°F"), kv("Dew pt", f(d.dew_f), "°F"));
      h += line(kv("Clouds", d.cloud_pct == null ? "--" : `${f(d.cloud_pct)}% ${d.cloud_code}`), kv("Precip", f(d.pop), "%"));
      if (d.high_pct != null) {        // Open-Meteo's layers: the high (cirrus) cloud, and the larger of low and mid
        h += line(kv("High cloud", f(d.high_pct), "%"), kv("Low/mid", f(d.lowmid_pct), "%"));
      }
      h += line(kv("Wind", `${f(d.wind_mph)} / ${f(d.gust_mph)}`, "mph gust"));
      if (d.air && d.air.aod != null) h += line(kv("Air", `${d.air.word} · AOD ${d.air.aod.toFixed(2)}`));
      else h += `<div class="err">air: ${esc(d.air_error || "--")}</div>`;
    }
    if (!k) h += '<div class="err">Kp: loading…</div>';
    else if (!k.ok) h += `<div class="err">${esc(k.error)}</div>`;
    else {
      const d = k.data, kp = d.kp ?? d.kp_max_tonight ?? 0;
      // aurora now: OVATION's chance within sight, in the dark (Sun 12°+ down), can raise the Kp rule's answer
      const an = this.live() && this.aur?.ok ? this.aur.data : null;
      const darkNow = A.bodyAltAz("sun", Date.now() / 1000, this.place.lat, this.place.lon).alt < -12;
      let chance = d.chance;
      if (an && darkNow && an.level) chance = an.level === "cam" ? (chance === "high" ? "high" : "some") : "high";
      const cls = chance === "high" ? "high" : chance === "some" ? "some" : "";
      h += `<div class="kp ${cls}"><span class="k">Kp</span><span class="v">${d.kp == null ? f(d.kp_max_tonight, 1) : f(d.kp, 1)}</span>`
        + `<span class="kpbar ${cls}"><i style="width:${Math.min(100, Math.max(2, kp / 9 * 100))}%"></i></span></div>`;
      const n = this.night(), real = Date.now() / 1000;
      const which = n && n.end > real && n.end - real < 86400 ? "tonight" : n ? `${Z.parts(n.start, this.zone()).wd} night` : "tonight";
      const say = { high: "AURORA LIKELY", some: "aurora possible", none: "no aurora" }[chance];
      if (d.kp_max_tonight != null) h += `<div class="when">forecast max ${f(d.kp_max_tonight, 1)} ${which}</div>`;
      const need = d.kp_needed <= 0.5 ? "any Kp will do" : d.kp_needed > 9 ? "needs Kp 9+" : `needs Kp ${f(d.kp_needed, 0)}`;
      h += `<div class="when">${say} · ${need}</div>`;
      if (an) h += this.aurLine(an);
    }
    this.wxBox.innerHTML = h;
  }

  /** One line under Kp: OVATION's chance of aurora within sight in the next hour, and the solar wind due at Earth. */
  aurLine(an) {
    const o = an.ov, w = an.sw, real = Date.now() / 1000, parts = [], tip = [];
    if (o) {
      const pole = this.place.lat >= 0 ? "N" : "S";
      parts.push(`now ${o.cam}% in sight`);
      tip.push(`OVATION (NOAA), for ${this.hhmm(o.fc)}: chance of aurora overhead ${o.over}%; within ${Math.round(O.AUR.eyeKm * 0.621371)} mi `
        + `(seen low by eye) ${o.eye}%; within ${Math.round(O.AUR.camKm * 0.621371)} mi (a camera, low to the ${pole === "N" ? "north" : "south"}) `
        + `${o.cam}%${o.at_km ? `, at ${Math.abs(o.at_lat)}°${o.at_lat >= 0 ? "N" : "S"} ${Math.round(o.at_km * 0.621371)} mi away` : ""}`);
    }
    if (w) {
      const strong = O.swStrong(w);
      parts.push(`Bz ${w.bz > 0 ? "+" : ""}${w.bz.toFixed(0)} · ${w.speed == null ? "--" : Math.round(w.speed)} km/s${strong ? " · strong" : ""}`);
      tip.push(`Solar wind due at Earth${w.arrive ? ` ${w.arrive > real ? `in ${Math.round((w.arrive - real) / 60)} min` : "now"}` : ""}: `
        + `Bz ${w.bz.toFixed(1)} nT (30-min average ${w.bz30.toFixed(1)}; south, negative, feeds the aurora`
        + `${w.south_min ? `; south for ${w.south_min} min` : ""}), ${w.speed == null ? "?" : Math.round(w.speed)} km/s, `
        + `${w.density == null ? "?" : w.density.toFixed(1)} protons/cm³`);
    }
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    return parts.length ? `<div class="when aur" title="${esc(tip.join(". "))}">${parts.join(" · ")}</div>` : "";
  }

  // ---------------------------------------------------------------- events
  drawEvents() {
    const e = this.ev;
    if (!e || !this.evBox) return;
    const now = this.now();
    const round = this.layout === "round", maxRows = round ? 5 : 14;
    // a picked time: the list is for that night (clock times tonight, whole days after), not a live countdown
    const live = this.live(), zone = this.zone(), n = this.night();
    const day0 = Z.parts(n && !live ? n.start : now, zone), dayN = (p) => Date.UTC(p.y, p.mo - 1, p.d) / 86400000;
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const on = `${MON[day0.mo - 1]} ${day0.d}`;
    this.evHead.textContent = live ? (e.near ? "Upcoming interesting events:" : "Upcoming eclipses & meteor showers:")
      : e.near ? `Events of interest for ${on}:` : `Eclipses & meteor showers from ${on}:`;
    this.evHead.title = e.near ? "" : "Launches, ISS passes, Starlink trains and comets are only forecast for the next 10 days.";
    const list = (e.events || []).filter((x) => x.end > now).slice(0, maxRows);
    const inWin = (w) => w && now >= w[0] && now < w[1];
    const look = (x) => (inWin(x.shimmer) ? "shimmer" : inWin(x.pink) ? "pink" : !x.pink && x.kind === "eclipse" ? "dim" : "");
    const countdown = (x) => {
      if (!x.timed) return !round && x.date ? x.date : "";
      if (!live) {
        if (n && x.start < n.end) return Z.hhmm(x.start, zone);
        return `${Math.max(1, dayN(Z.parts(x.start, zone)) - dayN(day0))}d`;
      }
      if (now < x.start) {
        const s = x.start - now;
        return s >= 86400 ? `${Math.floor(s / 86400)}d` : `-${pad(Math.floor(s / 3600))}:${pad(Math.floor(s % 3600 / 60))}`;
      }
      const s = now - x.start;
      return x.plus ? `+${pad(Math.floor(s / 3600))}:${pad(Math.floor(s % 3600 / 60))}` : "underway";
    };
    // same rows as last time: only update the countdowns, so a tap that lands during the 10 s refresh still counts
    const sig = list.map((x) => `${x.id}|${x.title}|${x.sub}|${look(x)}`).join("\n") + this.layout;
    if (sig === this.evSig && this.evBox.childElementCount === list.length) {
      list.forEach((x, i) => { const c = this.evBox.children[i].querySelector(".c"); if (c) c.textContent = countdown(x); });
      return;
    }
    this.evSig = sig;
    this.evBox.innerHTML = "";
    if (!list.length) { el("div", { class: "empty" }, this.evBox, e.error ? `events: ${e.error}` : "nothing coming up"); return; }
    list.forEach((x, i) => {
      const row = el("div", { class: "row", role: "button", tabindex: "0" }, this.evBox);
      if (round) {
        const y = 702 + i * 33 + 16.5;
        const right = 540 + Math.sqrt(Math.max(0, 540 * 540 - (y - 540) ** 2)) - 34;
        row.style.width = `${Math.max(200, right - 556)}px`;
      }
      if (x.id) row.dataset.id = x.id;
      if (look(x)) row.classList.add(look(x));
      const t = el("span", { class: "t" }, row, x.title);
      if (x.sub) el("span", { class: "s" }, t, x.sub);
      el("span", { class: "c" }, row, countdown(x));
      row.addEventListener("keydown", (ev) => { if (ev.key === "Enter") this.openEvent(x.id); });
    });
  }

  openEvent(id) {
    const x = (this.ev?.events || []).find((e) => e.id === id);
    if (!x) return;
    const m = this.openModal("");
    el("h2", {}, m, x.title);
    const when = x.timed ? `${x.date} ${x.hhmm}` : x.date;
    el("div", { class: "sub2" }, m, [x.sub, when].filter(Boolean).join(" · "));
    const body = el("div", { class: "body" }, m);
    this.modalBody = body;
    const grid = el("div", { class: "grid" }, body);
    for (const [k, v] of x.details || []) { el("span", { class: "k" }, grid, k); el("span", {}, grid, String(v)); }
    if (x.image && /^https:\/\//.test(x.image)) {
      const img = el("img", { class: "pic", alt: "", src: x.image, referrerpolicy: "no-referrer" }, body);
      img.addEventListener("error", () => img.remove());
    }
    if (x.desc) el("div", { class: "desc" }, m, x.desc);
    this.calButtons(x, m);
    if ((x.videos || []).length) {
      const vids = el("div", { class: "vids" }, m);
      for (const v of x.videos) {
        if (v.youtube && /^[\w-]{6,20}$/.test(v.youtube)) {
          const b = el("button", { type: "button" }, vids, `▶ ${v.label}`);
          b.addEventListener("click", () => {
            this.modalBody.innerHTML = "";
            el("iframe", { src: `https://www.youtube-nocookie.com/embed/${v.youtube}?autoplay=1`, allow: "autoplay; encrypted-media",
              allowfullscreen: "", title: v.label }, this.modalBody);
            m.querySelector(".desc")?.remove();
          });
        } else {
          // X and the rest refuse to play inside another page: open them in a new tab
          el("a", { href: v.url, target: "_blank", rel: "noopener noreferrer", class: "btn" }, vids, `↗ ${v.label}`);
        }
      }
    }
  }

  /** "Add to calendar" for a timed event still ahead: a calendar file with a reminder 20 min before (the Worker's api/ics),
   *  and Google Calendar's own add-event page. Nothing about the place goes along except what the event's text says. */
  calButtons(x, m) {
    if (!x.timed || x.start < Date.now() / 1000) return;
    const t0 = Math.round(x.start), mins = Math.round(Math.min(240, Math.max(10, (x.end - x.start) / 60)));
    const slips = x.kind === "launch" ? "Launch times often slip: open the event again in Tonight's Sky for the latest." : "";
    const desc = [x.sub, ...(x.details || []).map(([k, v]) => `${k}: ${v}`), slips, "https://astro.unclemoke.com/"]
      .filter(Boolean).join("\n").slice(0, 1400);
    const q = new URLSearchParams({ t: t0, d: mins, a: 20, title: x.title, desc, uid: x.id || `ev-${t0}`,
      url: "https://astro.unclemoke.com/" });
    const g = (s) => new Date(s * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const gq = new URLSearchParams({ action: "TEMPLATE", text: x.title, dates: `${g(t0)}/${g(t0 + mins * 60)}`, details: desc });
    const row = el("div", { class: "vids cal" }, m);
    el("a", { href: `api/ics?${q}`, class: "btn", title: "A calendar file with a reminder 20 minutes before" }, row,
      "+ Add to calendar");
    el("a", { href: `https://calendar.google.com/calendar/render?${gq}`, target: "_blank", rel: "noopener noreferrer",
      class: "btn" }, row, "↗ Google Calendar");
  }

  openModal(cls) {
    const m = this.modal;
    m.innerHTML = "";
    m.className = `modal ${cls}`.trim();
    m.onclick = null;
    const close = el("button", { class: "x", "aria-label": "Close", type: "button" }, m, "×");
    close.addEventListener("click", (e) => { e.stopPropagation(); this.closeModal(); });
    m.hidden = false;
    return m;
  }

  closeModal() {
    if (!this.modal) return;
    this.modal.hidden = true;
    this.modal.innerHTML = "";               // stops an embedded video too
  }

  // ---------------------------------------------------------------- clouds now (clouds.js: satellite pictures)
  drawClouds() {
    const b = this.cloudBox;
    if (!b) return;
    b.innerHTML = "";
    const head = el("div", { class: "hd" }, b);
    el("span", { class: "k" }, head, "Clouds now");
    const r = this.clouds;
    if (!r) { el("span", { class: "err" }, head, "loading…"); return; }
    if (!r.ok) { el("span", { class: "err" }, head, r.error); return; }
    const w = el("span", { class: "thumb" }, head);
    w.append(r.thumb);
    el("i", {}, w);                                     // you are here
    el("span", { class: "v", title: `${r.sat.name} satellite picture` }, head, this.hhmm(r.t));
    b.title = `Clouds now: ${r.sat.name} satellite picture from ${this.hhmm(r.t)}. Tap for the map`;
  }

  async openClouds() {
    const m = this.openModal("sky clouds");
    m.onclick = (e) => { if (!e.target.closest("select, a, button")) this.closeModal(); };   // a tap anywhere else closes it
    el("h2", {}, m, "Clouds now");
    const sub = el("div", { class: "sub2" }, m, "loading…");
    const p = this.place, sat = CL.satFor(p.lat, p.lon);
    if (!sat) {
      sub.textContent = "No live satellite pictures here: the free ones cover the Americas, East Asia and Australia.";
      return;
    }
    const v = this.cloudView ||= { kind: "color", wide: false, aurora: true };
    const body = el("div", { class: "body" }, m);
    const col = el("div", { class: "col" }, body);
    const ctl = el("div", { class: "ctl" }, col);
    const btn = (label, on, fn) => {
      const b = el("button", { type: "button", class: on ? "on" : "" }, ctl, label);
      b.addEventListener("click", (e) => { e.stopPropagation(); fn(b); });
      return b;
    };
    const legend = el("ul", { class: "legend" }, col);
    const key = el("div", { class: "key" }, col);
    const src = el("div", { class: "src" }, col);
    const box = el("div", { class: "map" }, body);
    const frame = el("canvas", { width: 500, height: 500 }, box);
    const over = el("canvas", { width: 500, height: 500 }, box);
    const aurCv = el("canvas", { width: 500, height: 500 }, box);   // the aurora oval (OVATION), over the coastlines
    const svg = el("svg", { viewBox: "0 0 500 500" }, box);
    // "still waiting" pill over the map: what it's waiting for, and after a few seconds how long, so a slow server
    // doesn't look like a stuck page
    const busyEl = el("div", { class: "busy" }, box);
    busyEl.hidden = true;
    el("i", { class: "spin" }, busyEl);
    const busyTx = el("span", {}, busyEl), busySlow = el("small", {}, busyTx);
    let busyAt = 0, busyT = null, busyMsg = "";
    const busy = (msg) => {                            // null: done
      clearInterval(busyT);
      if (msg == null || !live()) { busyEl.hidden = true; return; }
      if (busyEl.hidden) busyAt = Date.now();
      busyEl.hidden = false; busyMsg = msg;
      const tick = () => {
        if (!live()) { clearInterval(busyT); return; }
        const sec = Math.round((Date.now() - busyAt) / 1000);
        busyTx.firstChild?.nodeType === 3 ? (busyTx.firstChild.data = busyMsg) : busyTx.prepend(busyMsg);
        busySlow.textContent = sec >= 5 ? `Slow server: ${sec} s so far. A piece is skipped after 15 s.` : "";
      };
      tick();
      busyT = setInterval(tick, 1000);
    };
    let gen = 0, loopT = null;
    const stop = () => { clearTimeout(loopT); loopT = null; loopB.textContent = "▶ Last 2 hours"; loopB.classList.remove("on"); };
    const live = () => !m.hidden && m.classList.contains("clouds");
    const ago = (t) => `${this.hhmm(t)}, ${Math.max(0, Math.round((Date.now() / 1000 - t) / 60))} min ago`;
    const show = (cv) => { const c = frame.getContext("2d"); c.clearRect(0, 0, 500, 500); c.drawImage(cv, 0, 0); };
    const kind = () => (v.kind === "color" && !sat.color ? "ir" : v.kind);
    // the layer for the chosen kind: cloud phase is Night Microphysics once the Sun is down here, else the day recipe
    const layerNow = () => {
      const k = kind();
      if (k === "phase") return A.bodyAltAz("sun", Date.now() / 1000, p.lat, p.lon).alt < 0 ? sat.night : sat.day;
      return k === "dust" ? sat.dust : k === "ir" ? sat.ir : sat.color;
    };
    const NOTES = {
      [sat.color]: ["Night: city lights sharp = clear", "Gray to white veil: high cloud; lights still showing through = thin cirrus",
        "Pale blue: low cloud or fog", "Day: a true-color photo"],
      [sat.ir]: ["Infrared: the colder the cloud top, the brighter, so high cloud stands out",
        "Faint gray streaks: thin high cloud (cirrus)", "Colors: the coldest, thickest high cloud (red: storm tops)",
        ...(sat.color ? ["Low cloud and fog can look like the ground: try Color"] : [])],
      [sat.night]: ["Night Microphysics: sorts clouds by type at night (the day recipe while the Sun is up here)",
        "Dark blue, purple, black: thin high ice cloud (cirrus), easy to miss by eye"],
      [sat.day]: sat.name === "Himawari"
        ? ["Day Microphysics: cloud phase and particle size by day (Night Microphysics after sunset here)",
          "Burgundy, olive: thin cirrus"]
        : ["Day Cloud Type: Day Cloud Phase Distinction with the 1.38 µm cirrus band (Night Microphysics after sunset here)",
          "Teal: thin cirrus"],
      [sat.dust]: ["Dust: dust and smoke dim the stars even under a clear sky",
        "Magenta to pink: dust by day; at night its color depends on its height"],
    };
    const drawKey = async (layer, my) => {
      key.innerHTML = "";
      const u = CL.keyUrl(sat, layer);
      if (u) {                                         // RealEarth's key, redrawn dark
        const im = new Image();
        im.crossOrigin = "anonymous";
        im.onload = () => {
          if (my !== gen) return;
          try { key.append(CL.darkKey(im)); } catch { el("img", { src: u, alt: "Color key" }, key); }
          el("div", { class: "kt" }, key, `Key: SSEC RealEarth${sat.key?.[layer] ? " (GOES's, same recipe)" : ""}`);
        };
        im.src = u;
        return;
      }
      if (layer !== sat.ir) return;
      let sc;
      try { sc = await CL.irScale(); } catch { return; }
      if (my !== gen) return;
      el("div", { class: "kt" }, key, "Cloud-top temperature, °F: colder is higher");
      const W = 320, H = 46, cv = el("canvas", { width: W * 2, height: H * 2, style: `width:${W}px;height:${H}px` }, key);
      const c = cv.getContext("2d"), lo = sc[0].lo, hi = sc[sc.length - 1].hi, x = (tc) => (tc - lo) / (hi - lo) * W * 2;
      for (const e of sc) { c.fillStyle = `rgb(${e.rgb})`; c.fillRect(x(e.lo), 0, Math.ceil(x(e.hi) - x(e.lo)) + 1, 32); }
      c.strokeStyle = "#3a4654"; c.lineWidth = 2; c.strokeRect(1, 1, W * 2 - 2, 30);
      c.fillStyle = "#c8d2de"; c.font = "26px sans-serif"; c.textAlign = "center";
      for (const f of [-120, -80, -40, 0, 40, 80, 120]) {
        const px = x((f - 32) / 1.8);
        c.fillRect(px - 1, 32, 2, 8);
        c.fillText(`${f}`, Math.min(W * 2 - 30, Math.max(30, px)), 72);
      }
    };
    let ts = [], layer = "", z = 7;
    const draw = async () => {
      const my = ++gen;
      stop();
      layer = layerNow();
      z = v.wide ? 5 : 7;
      sub.textContent = "loading…";
      legend.innerHTML = "";
      for (const x of NOTES[layer] || []) el("li", {}, legend, x);
      src.innerHTML = "";
      src.append(CL.isRE(layer)
        ? `${sat.name} satellite via SSEC RealEarth, University of Wisconsin · pictures arrive 10–20 min late · coastlines © OpenStreetMap contributors · `
        : `${sat.name} satellite via NASA GIBS · pictures arrive 30–60 min late · coastlines © OpenStreetMap contributors · `);
      el("a", { href: "about.html#clouds", target: "_blank" }, src, "more");
      drawKey(layer, my);
      aurCv.getContext("2d").clearRect(0, 0, 500, 500);
      delete aurCv.dataset.lines;
      const oc = over.getContext("2d");
      oc.clearRect(0, 0, 500, 500);
      CL.picture(CL.COAST, null, p.lat, p.lon, z, 500).then((coast) => {   // drawn whenever it lands
        if (my !== gen || !live()) return;
        oc.clearRect(0, 0, 500, 500); oc.globalAlpha = 0.6; oc.drawImage(coast, 0, 0); oc.globalAlpha = 1;
      });
      const onTile = (cv, n, of) => { if (my === gen && live()) { show(cv); busy(`Loading the picture: ${n} of ${of} pieces`); } };
      busy("Getting the list of pictures");
      try {
        ts = await CL.times(layer);
        if (my !== gen) return;
        const t = ts[ts.length - 1], back = ts.slice(-3).reverse();   // a missing piece: from 10 or 20 min before
        frame.getContext("2d").clearRect(0, 0, 500, 500);
        busy("Loading the picture");
        const pic = await CL.picture(layer, back, p.lat, p.lon, z, 500, 500, onTile);
        if (my !== gen || !live()) return;
        busy(null);
        show(pic);
        sub.textContent = ago(t) + (pic.older ? ` · ${pic.older} of ${pic.tiles} pieces from earlier` : "")
          + (pic.missing ? ` · ${pic.missing} missing` : "");
      } catch (ex) { if (my === gen) { busy(null); sub.textContent = O.errText(ex); } return; }
      // rings: the two largest of these that fit
      svg.innerHTML = "";
      const mpp = CL.miPerPx(p.lat, z), fit = [25, 50, 100, 200, 400, 800].filter((r) => r / mpp < 235).slice(-2);
      for (const r of fit) {
        el("circle", { cx: 250, cy: 250, r: r / mpp, fill: "none", stroke: "#fff", "stroke-opacity": .45, "stroke-width": 1.5, "stroke-dasharray": "6 6" }, svg);
        el("text", { x: 250 + r / mpp * .72 + 4, y: 250 - r / mpp * .72 - 4, class: "ring" }, svg, `${r} mi`);
      }
      el("text", { x: 250, y: 24, class: "n" }, svg, "N");
      el("circle", { cx: 250, cy: 250, r: 7, fill: "#ffd400", stroke: "#000", "stroke-width": 2.5 }, svg);   // you
      drawAur(my);
    };
    // the aurora oval: OVATION's chance of aurora overhead in the next hour, as contour lines at 10%, 50% and 90%
    // (green, yellow, red: NOAA's own colors) with a dark edge, so they stay apart from the pictures' own colors;
    // marching squares over the 1° grid. A label says what they are, or that there's none on this map.
    const AUR_LINES = [[10, "#3ce67a"], [50, "#ffe600"], [90, "#ff3b2f"]];
    const drawAur = async (my) => {
      const ac = aurCv.getContext("2d");
      ac.clearRect(0, 0, 500, 500);
      delete aurCv.dataset.lines;
      if (!v.aurora) return;
      let ov;
      try { ov = await O.ovation(); } catch { return; }
      if (my !== gen || !live()) return;
      const grid = new Map();
      for (let i = 0; i < ov.cells.length; i += 2) grid.set(ov.cells[i], ov.cells[i + 1]);
      const val = (la, lo) => (la < -90 || la > 90 ? 0 : grid.get((((lo % 360) + 360) % 360) * 181 + la + 90) || 0);
      const latSpan = z >= 7 ? 5 : 14, lonSpan = Math.min(90, latSpan / Math.max(0.2, Math.cos(p.lat * Math.PI / 180)));
      const la0 = Math.floor(p.lat - latSpan), la1 = Math.ceil(p.lat + latSpan);
      const lo0 = Math.floor(p.lon - lonSpan), lo1 = Math.ceil(p.lon + lonSpan);
      const px = (la, lo) => CL.toPx(la, lo, p.lat, p.lon, z, 500);
      let shown = 0;
      for (const [thr, color] of AUR_LINES) {
        const segs = [];
        for (let la = la0; la < la1; la++) for (let lo = lo0; lo < lo1; lo++) {
          const c = [[la, lo, val(la, lo)], [la, lo + 1, val(la, lo + 1)], [la + 1, lo + 1, val(la + 1, lo + 1)], [la + 1, lo, val(la + 1, lo)]];
          const pts = [];
          for (let e = 0; e < 4; e++) {                // the square's sides in turn: where the chance crosses thr
            const [aLa, aLo, a] = c[e], [bLa, bLo, b] = c[(e + 1) % 4];
            if ((a >= thr) !== (b >= thr)) {
              const f = (thr - a) / (b - a);
              pts.push([aLa + (bLa - aLa) * f, aLo + (bLo - aLo) * f]);
            }
          }
          if (pts.length >= 2) segs.push([pts[0], pts[1]]);
          if (pts.length === 4) segs.push([pts[2], pts[3]]);
        }
        if (!segs.length) continue;
        shown++;
        const path = new Path2D();
        for (const [a, b] of segs) { path.moveTo(...px(...a)); path.lineTo(...px(...b)); }
        ac.lineCap = ac.lineJoin = "round";
        ac.strokeStyle = "rgba(0,0,0,.7)"; ac.lineWidth = 6; ac.stroke(path);
        ac.strokeStyle = color; ac.lineWidth = 2.5; ac.stroke(path);
      }
      // the label, on the canvas (each percentage in its line's color)
      ac.font = "600 17px system-ui, sans-serif";
      ac.lineWidth = 4; ac.strokeStyle = "#000"; ac.lineJoin = "round";
      let x = 12;
      const say = (t, color) => { ac.strokeText(t, x, 488); ac.fillStyle = color; ac.fillText(t, x, 488); x += ac.measureText(t).width; };
      if (!shown) say("Aurora oval: none on this map", "#c8d2de");
      else {
        say("Aurora chance, next hour: ", "#c8d2de");
        AUR_LINES.forEach(([thr, color], i) => say(`${thr}%${i < 2 ? "  " : ""}`, color));
      }
      aurCv.dataset.lines = String(shown);            // how many of the three lines are on the map
    };
    const kinds = [["color", "Color"], ["ir", "Infrared"], ["phase", "Cloud phase"], ["dust", "Dust"]];
    const kindB = kinds.map(([k, label]) => {
      const b = btn(label, kind() === k, () => {
        v.kind = k;
        for (const x of kindB) x.classList.toggle("on", x === b);
        draw();
      });
      b.hidden = k === "color" && !sat.color;
      return b;
    });
    const aurB = btn("Aurora oval", v.aurora, () => { v.aurora = !v.aurora; aurB.classList.toggle("on", v.aurora); drawAur(gen); });
    el("span", { class: "gap" }, ctl);
    const nearB = btn("Near", !v.wide, () => { v.wide = false; nearB.classList.add("on"); wideB.classList.remove("on"); draw(); });
    const wideB = btn("Wide", v.wide, () => { v.wide = true; wideB.classList.add("on"); nearB.classList.remove("on"); draw(); });
    const loopB = el("button", { type: "button", class: "loop" }, ctl, "▶ Last 2 hours");
    loopB.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (loopT) { stop(); return; }
      const my = gen, last = ts[ts.length - 1];
      if (!last) return;
      const pick = ts.filter((t) => t >= last - 2 * 3600 && Math.round((last - t) / 600) % 2 === 0);
      loopB.textContent = "loading…";
      busy(`Loading the last 2 hours: 0 of ${pick.length} pictures`);
      let n = 0;
      const before = (t) => ts.filter((u) => u <= t).slice(-3).reverse();
      const all = await Promise.all(pick.map((t) => CL.picture(layer, before(t), p.lat, p.lon, z, 500).then((c) => {
        if (my === gen) { loopB.textContent = `loading ${++n}/${pick.length}…`; busy(`Loading the last 2 hours: ${n} of ${pick.length} pictures`); }
        return [t, c];
      })));
      if (my !== gen || !live()) return;
      busy(null);
      const frames = all.filter(([, c]) => c.missing * 2 <= c.tiles);   // skip pictures mostly not there
      if (!frames.length) { stop(); return; }
      loopB.textContent = "■ Stop"; loopB.classList.add("on");
      let i = 0;
      const step = () => {
        if (my !== gen || !live()) { stop(); return; }
        show(frames[i][1]);
        sub.textContent = ago(frames[i][0]);
        const hold = i === frames.length - 1 ? 1600 : 450;
        i = (i + 1) % frames.length;
        loopT = setTimeout(step, hold);
      };
      step();
    });
    draw();
  }

  // ---------------------------------------------------------------- sky darkness
  drawDark() {
    const b = this.darkBox;
    if (!b) return;
    b.innerHTML = "";
    const head = el("div", { class: "hd" }, b);
    el("span", { class: "k" }, head, "Sky darkness");
    const r = this.dark;
    if (!r) return;
    const d = r.ok ? r.data : null;
    if (!d || d.error) { el("span", { class: "err" }, head, d?.error || r.error || "--"); return; }
    const z = d.here;
    el("span", { class: "v" }, head, z ? `zone ${z.name}` : "on water");
    const bar = el("div", { class: "bar" }, b);
    d.zones.forEach((q, k) => {
      const c = el("i", { style: `background:${rgbCss(q.rgb)}` }, bar);
      if (z && k === z.z) c.className = "on";
    });
    if (z) el("b", { class: "arrow", style: `left:${(z.z + 0.5) / d.zones.length * 100}%` }, bar);
  }

  async openDark() {
    const m = this.openModal("sky");
    m.onclick = (e) => { if (!e.target.closest("select, a")) this.closeModal(); };   // a tap anywhere closes it
    el("h2", {}, m, "Sky darkness");
    const sub = el("div", { class: "sub2" }, m, "loading…");
    const p = this.place;
    let d;
    try { d = await DK.here(p.lat, p.lon, { withMap: true, sourceId: this.darkSrc }); }
    catch (ex) { sub.textContent = String(ex.message || ex); return; }
    if (m.hidden || !m.classList.contains("sky")) return;
    if (d.error) { sub.textContent = d.error; return; }
    sub.textContent = `${d.radius_mi} miles around · artificial zenith brightness`;
    const body = el("div", { class: "body" }, m);
    const col = el("div", { class: "col" }, body);
    const grid = el("div", { class: "grid" }, col);
    const kv = (k, v, zone) => {
      el("span", { class: "k" }, grid, k);
      const s = el("span", {}, grid);
      if (zone) el("i", { class: "chip", style: `background:${rgbCss(d.zones[zone.z].rgb)}` }, s);
      s.append(v);
    };
    const mag = (q) => (q.mag[0] == null ? `< ${q.mag[1].toFixed(2)}` : `${q.mag[0].toFixed(2)}–${q.mag[1].toFixed(2)}`);
    const lpi = (q) => (q.lpi[1] == null ? `> ${q.lpi[0]}` : `${q.lpi[0]}–${q.lpi[1]}`);
    const z = d.here;
    if (z) {
      kv("Here", `zone ${z.name}`, z);
      kv("Sky", `${mag(z)} mag/″²`);
      kv("Man-made", `${lpi(z)} × natural`);
    } else kv("Here", "on water");
    if (d.darkest) kv("Darkest", `zone ${d.darkest.name}`, d.darkest);
    el("div", { class: "hd" }, col, d.darker.length ? "Darker skies, nearest" : "Nothing darker in 100 mi");
    const list = el("div", { class: "darker" }, col);
    for (const x of d.darker) {
      const row = el("div", {}, list);
      el("i", { style: `background:${rgbCss(d.zones[x.z].rgb)}` }, row);
      el("span", { class: "zn" }, row, x.name);
      el("span", {}, row, `${x.mi < 10 ? x.mi.toFixed(1) : Math.round(x.mi)} mi ${x.dir}`);
    }
    const src = el("div", { class: "src" }, col);
    if (d.sources.length > 1) {
      const sel = el("select", { "aria-label": "Atlas" }, src);
      for (const s of d.sources) el("option", { value: s.id, selected: s.id === d.source.id ? "" : null }, sel, s.short);
      sel.addEventListener("change", () => { this.darkSrc = sel.value; this.loadDark(); this.openDark(); });
    } else src.append(d.source.short);
    src.append(" · ");
    el("a", { href: "about.html#dark", target: "_blank" }, src, "about the zones");
    this.drawDarkMap(el("div", { class: "map" }, body), d);
  }

  drawDarkMap(box, d) {
    const n = d.map.n, S = 500, R = S / 2;
    const cv = el("canvas", { width: n, height: n }, box);
    const ctx = cv.getContext("2d"), img = ctx.createImageData(n, n);
    const cols = d.zones.map((q) => q.rgb);
    for (let i = 0; i < n * n; i++) {
      const v = d.map.img[i];
      if (v === 255) continue;
      const c = v < cols.length ? cols[v] : d.water_rgb;
      img.data.set([c[0], c[1], c[2], 255], i * 4);
    }
    ctx.putImageData(img, 0, 0);
    const svg = el("svg", { viewBox: `0 0 ${S} ${S}` }, box);
    const px = (mi) => mi / d.radius_mi * (R - 1);
    el("circle", { cx: R, cy: R, r: px(50), fill: "none", stroke: "#fff", "stroke-opacity": .35, "stroke-width": 1.5, "stroke-dasharray": "6 6" }, svg);
    el("circle", { cx: R, cy: R, r: R - 1, fill: "none", stroke: "#8fa3c8", "stroke-width": 2 }, svg);
    const t = (x, y, s, attrs = {}) => el("text", { x, y, ...attrs }, svg, s);
    t(R, 24, "N", { class: "n" });
    t(R + px(50) * .72 + 4, R - px(50) * .72 - 4, "50 mi", { class: "ring" });
    t(R + px(100) * .72 + 4, R - px(100) * .72 - 4, "100 mi", { class: "ring" });
    const placed = [[R - 9, 23]];
    for (const x of [...d.darker].reverse()) {
      const cx = R + px(x.x_mi), cy = R - px(x.y_mi);
      el("circle", { cx, cy, r: 6, fill: rgbCss(d.zones[x.z].rgb), stroke: "#fff", "stroke-width": 2 }, svg);
      if (Math.hypot(cx - R, cy - R) < 16 || placed.some(([a, b]) => Math.abs(a - cx) < 34 && Math.abs(b - cy) < 22)) continue;
      placed.push([cx, cy]);
      t(cx + 9, cy - 7, x.name, { class: "lab" });
    }
    el("circle", { cx: R, cy: R, r: 8, fill: "#ffd400", stroke: "#000", "stroke-width": 2.5 }, svg);     // you
  }

  // ---------------------------------------------------------------- the night's prospects (merit.js)
  /** Many loads finish close together (sky, weather, Kp, events): score once after the last of them. */
  queueMerit() {
    clearTimeout(this.meritT);
    this.meritT = setTimeout(() => this.loadMerit().catch((ex) => console.error("prospects", ex)), 200);
  }

  async loadMerit() {
    const p = this.place, night = this.sky?.night;
    if (!p || !this.sky) return;
    const my = ++this.meritRun;
    if (!night) { this.merit = { none: true }; this.drawMerit(); return; }
    const { lat, lon } = p, zone = this.zone(), now = this.now(), cfg = M.CFG;
    const key = `${lat},${lon}`;
    if (this.meritLp?.key !== key) {
      let lp = null;
      try { lp = M.lpFromZones(await DK.zonesAt(M.lpPoints(lat, lon, cfg)), cfg); } catch (ex) { console.warn("prospects: sky darkness", ex); }
      if (p !== this.place) return;
      this.meritLp = { key, lp };
    }
    const quiet = (pr) => pr.catch(() => null);
    const fetches = Promise.all([quiet(O.forecastSeries(lat, lon)), quiet(O.airSeries(lat, lon)), quiet(O.kpData())]);
    // a new night (or place): score it at once without weather, "?" and the no-forecast cloud, until the forecast lands
    if (this.merit?.night?.start !== night.start || this.merit?.place !== p) this.scoreMerit(p, night, null, null, null, now, zone);
    const [wx, air, kp] = await fetches;
    if (my !== this.meritRun || p !== this.place) return;
    this.scoreMerit(p, night, wx, air, kp, now, zone);
  }

  /** Score the night. Without a forecast for it (none yet, failed, or past its end) the night is scored as if clear. */
  scoreMerit(p, night, wx, air, kp, now, zone) {
    const { lat, lon } = p, cfg = M.CFG;
    const wxState = HU.forecastState(wx, night, Date.now() / 1000);
    if (wxState === "none") wx = null;
    // one-off events: launches (with distance), ISS passes, Starlink trains and comets, from what the events list fetched
    const evs = [];
    for (const L of this.ev?.data?.launches || []) {
      const site = O.LAUNCH_SITES.find((s) => s.id === L.loc_id);
      const plat = Number.isFinite(L.pad_lat) ? L.pad_lat : site?.lat, plon = Number.isFinite(L.pad_lon) ? L.pad_lon : site?.lon;
      if (plat != null) evs.push({ kind: "launch", t: L.t, dist_mi: O.distKm(lat, lon, plat, plon) * 0.621371, pad_lat: plat, pad_lon: plon, name: L.mission });
    }
    for (const e of this.ev?.events || []) {
      if (e.kind === "iss" || e.kind === "train") evs.push({ kind: e.kind, t: e.start, name: e.title });
      else if (e.kind === "comet") evs.push({ kind: "comet", name: e.title });
    }
    const o = { lat, lon, night, lp: this.meritLp.lp || PRISTINE, wx, air, kp, kpNeed: O.kpNeeded(lat, lon), cfg, zone };
    const res = M.computeNight(o);
    const ev = M.evaluate(res, now, cfg);
    const sc = M.scoreEvents(o, res, ev, night, evs, now);
    const fmt = (t) => Z.hhmm(t, zone), real = Date.now() / 1000;
    const hl = M.highlights(o, res, ev, M.losses(res, now, cfg), sc, night, fmt);
    if (wxState === "none") hl.advice.unshift("WX unknown: scored as if the sky were clear");
    else if (wxState === "stale") hl.advice.unshift(`Forecast ${Math.round((real - wx.fetched) / 3600)} h old: the scores may be off`);
    const hu = wx ? HU.headsUp(wx, air, night, now, fmt) : { items: [], low: null };
    const heads = [HU.forecastHead(wxState, wx, real), ...hu.items, HU.aprilHead(now, zone, hu.low)].filter(Boolean);
    const inProg = now >= night.start && now < night.end;
    const tonight = real < night.end && real > night.end - 86400;   // the real night ahead or under way (dawn to dawn)
    this.merit = { place: p, night, inProg, tonight, wxState, avg: inProg ? ev.avgLeft : ev.avg, best: inProg ? ev.bestLeft : ev.best,
      sight: inProg ? sc.remaining : sc.total, items: sc.items, hl, heads };
    this.drawMerit();
  }

  /** One prospect: the band word, then a bar of equal band segments with markers. marks: [[value, "up" | "dn"], ...]
   *  (up = the triangle under the bar, pointing up; dn = above it, pointing down). */
  prospect(head, v, bands, max, marks, note, unsure = "") {
    const n = bands.length, cuts = [...bands.map(([x]) => x), max];
    const pos = (x) => {                         // equal segments, linear within each
      const i = Math.max(0, bands.findLastIndex(([c]) => x >= c));
      return Math.min(1, (i + Math.min(1, Math.max(0, (x - cuts[i]) / (cuts[i + 1] - cuts[i])))) / n);
    };
    const lab = M.bandLabel(v, bands), k = bandIdx(n, bands.findIndex(([, l]) => l === lab));
    const segs = bands.map((_, i) => `<i style="background:${BAND_ARC[bandIdx(n, i)]}"></i>`).join("");
    const mk = marks.filter(([x]) => x != null).map(([x, d]) => `<b class="mk ${d}" style="left:${(pos(x) * 100).toFixed(1)}%"></b>`).join("");
    return `<div class="ghd">${head}</div><div class="gw b${k}">${lab}${unsure ? "?" : ""}</div><div class="gbar ${unsure}">${segs}${mk}</div>`
      + `<div class="gnote">${note}</div>`;
  }

  drawMerit() {
    if (!this.gL) return;
    const m = this.merit, cfg = M.CFG;
    const off = !m || m.none;                // shown once scored, and only for nights with a forecast
    this.gL.hidden = off; this.gR.hidden = off; this.heads.hidden = off;
    if (off) return;
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    this.heads.innerHTML = m.heads.map((h) => `<button class="hi" type="button" data-tip="${esc(h.tip)}" title="${esc(h.tip)}"`
      + ` aria-label="${esc(h.tip)}">${HU.HEAD_ICONS[h.icon]}</button>`).join("") + '<div class="htip" hidden></div>';
    // forecast none: "?" and gray markers (astronomy only); stale: "?" only
    const unsure = m.wxState === "none" ? "unk" : m.wxState === "stale" ? "stale" : "", q = unsure ? "?" : "";
    const peakAt = m.best ? this.hhmm(Math.round((m.best.t0 + m.best.t1) / 2 / 3600) * 3600) : null;
    this.gL.innerHTML = this.prospect("Photography", m.avg, cfg.bands, cfg.bandsMax,
      [[m.avg, "up"], [m.best?.pts, "dn"]],
      `▲ ${m.tonight ? "rest of night" : "on avg"}${peakAt ? ` · ▼ best ~${peakAt}${q}` : ""}`, unsure);
    // the top one or two things behind the sightings score
    const short = { launch: "launch", iss: "ISS", train: "Starlink train", comet: "comet", aurora: "aurora", shower: "meteors",
      eclipse: "lunar eclipse", core: "Milky Way core" };
    const top = m.items.filter((i) => i.score >= 0.1 && (!m.inProg || i.left)).sort((x, y) => y.score - x.score).slice(0, 2)
      .map((i) => `${short[i.kind] || i.name}${i.t && ["launch", "iss", "train"].includes(i.kind) ? ` ${this.hhmm(i.t)}` : ""}`);
    this.gR.innerHTML = this.prospect("Events/Sights", m.sight, cfg.evBands, cfg.evBandsMax, [[m.sight, "up"]],
      top.length ? top.join(" · ") : "nothing special", unsure);
    this.gL.title = this.gR.title = "Tap for what makes the night";
  }

  openMerit() {
    const m = this.merit;
    if (!m || m.none) return;
    const md = this.openModal("merit");
    md.onclick = (e) => { if (!e.target.closest("a")) this.closeModal(); };   // a tap anywhere closes it
    const n = m.night, cfg = M.CFG;
    el("h2", {}, md, m.hl.headline);
    el("div", { class: "sub2" }, md, `${Z.dayStr(n.start, this.zone())} night · sunset ${n.sunset.hhmm}`
      + (n.ast_eve ? `, dark ${n.ast_eve.hhmm}–${n.ast_morn?.hhmm ?? "–"}` : ", never fully dark") + `, sunrise ${n.sunrise.hhmm}`);
    const body = el("div", { class: "body" }, md);
    const ul = el("ul", {}, body);
    for (const [cls, arr] of [["good", m.hl.good], ["bad", m.hl.bad], ["adv", m.hl.advice]]) for (const t of arr) el("li", { class: cls }, ul, t);
    if (m.hl.events.length) el("li", { class: "ev" }, ul, m.hl.events.join("; "));
    const grid = el("div", { class: "grid" }, body);
    const kv = (k, v) => { el("span", { class: "k" }, grid, k); el("span", {}, grid, v); };
    const rest = m.inProg ? " for the rest of the night" : "";      // during a night both count only what's still ahead
    kv("Photography", `${M.bandLabel(m.avg, cfg.bands)}: ${m.avg.toFixed(2)} points per dark hour${rest}`);
    if (m.best) kv("Best hour", `${M.bandLabel(m.best.pts, cfg.bands)}: ${m.best.pts.toFixed(2)}, ${this.hhmm(m.best.t0)}–${this.hhmm(m.best.t1)}`);
    kv("Events/Sights", `${M.bandLabel(m.sight, cfg.evBands)}: ${m.sight.toFixed(1)} points${rest}`);
    for (const i of [...m.items].sort((a, b) => b.score - a.score)) {
      if (i.score < 0.05) continue;
      kv("", `${i.name}${i.t ? ` ${this.hhmm(i.t)}` : ""}: ${i.score.toFixed(1)}${i.left ? "" : " (over)"}`);
    }
    const how = el("div", { class: "how" }, body, "Photography: the Milky Way's core and arms, Jupiter, Saturn, aurora and a thin "
      + "crescent, each counted by how dark the sky is where it is (Moon, twilight, city light, haze) and by cloud, dew and wind; "
      + "the first hours of darkness count double. Meh / Okay / Fun / Amazing from 0, 0.15, 0.4 and 0.75 points an hour. "
      + "Events/Sights: things worth seeing by eye, times the weather: a launch 0.5 to 4.5 (most for a 'jellyfish': a lit plume over a dark sky, the Sun 4-15° down at the pad), an ISS pass or "
      + "Starlink train 1 to 4, a comet 1, a meteor shower 1 at its peak (less a night or two either side), aurora up to 10 × "
      + "the chance, a lunar eclipse up to 5, Jupiter and Saturn before midnight 0.2 each, the Milky Way's core 0.3 to 0.5. "
      + "Noteworthy from 1.5, Exceptional from 4. The weights are one photographer's taste: ");
    el("a", { href: "about.html#prospects", target: "_blank" }, how, "more on the About page");
    how.append(".");
  }

  // ---------------------------------------------------------------- what came from where
  drawStatus() {
    const s = this.status, u = this.ui.status;
    const item = (name, v) => {
      const ok = v === "ok" || /^NWS|^Open-Meteo|JPL/.test(v || "");
      return `<span class="${ok ? "ok" : "bad"}">${name}${v && v !== "ok" ? `: ${v}` : ""}</span>`;
    };
    u.innerHTML = [item("Forecast", s.weather), item("Kp", s.kp), item("Launches", s.launches), item("ISS", s.iss),
      item("Starlink", s.starlink), item("Comets", s.comets)].join(" · ");
  }
}

function wrapLon(lon) { return ((lon + 180) % 360 + 360) % 360 - 180; }

let leafletP = null;
function loadLeaflet() {
  leafletP ||= new Promise((resolve, reject) => {
    const css = el("link", { rel: "stylesheet", href: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css" }, document.head);
    void css;
    const s = el("script", { src: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js" }, document.head);
    s.onload = () => resolve(); s.onerror = () => { leafletP = null; reject(new Error("leaflet")); };
  });
  return leafletP;
}

window.app = new App();

// ------------------------------------------------------------------ night colors (red and dim, to keep dark-adapted eyes)
// Auto: on while the Sun is below -6° (past civil dusk) at the chosen place, by the real clock; or always on / off.
// The button cycles Auto -> On -> Off; the choice is kept on this device.
const NIGHT_MODES = ["auto", "on", "off"];
let nightMode = NIGHT_MODES.includes(O.load("night")) ? O.load("night") : "auto";
function applyNight() {
  const p = window.app?.place;
  const dark = nightMode === "on" || (nightMode === "auto" && p
    && A.bodyAltAz("sun", Date.now() / 1000, p.lat, p.lon).alt < -6);
  document.documentElement.classList.toggle("night", !!dark);
  const b = document.getElementById("night-btn");
  if (b) b.textContent = `Night: ${nightMode === "auto" ? `Auto${dark ? " (on)" : ""}` : nightMode === "on" ? "On" : "Off"}`;
}
document.getElementById("night-btn")?.addEventListener("click", () => {
  nightMode = NIGHT_MODES[(NIGHT_MODES.indexOf(nightMode) + 1) % NIGHT_MODES.length];
  O.save("night", nightMode);
  applyNight();
});
applyNight();
setInterval(applyNight, 30000);                 // dusk, dawn, and a new place are picked up within half a minute

// ------------------------------------------------------------------ offline app (sw.js keeps a copy of the site)
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch((ex) => console.warn("offline copy", ex)));
}
// Chrome / Edge / Android offer an install prompt: a button for it (iPhone: Share -> Add to Home Screen, see About)
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  const b = document.getElementById("install-btn");
  if (!b) return;
  b.hidden = false;
  b.onclick = async () => { b.hidden = true; e.prompt(); await e.userChoice.catch(() => null); };
});
window.addEventListener("appinstalled", () => {
  for (const id of ["install-btn", "install-link"]) { const b = document.getElementById(id); if (b) b.hidden = true; }
});
// "Install as app" (to About's how-to) only in a browser tab: not in the installed copy, nor in the Android app
{
  const installed = window.Capacitor || navigator.standalone
    || ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"].some((m) => matchMedia(`(display-mode: ${m})`).matches);
  const l = document.getElementById("install-link");
  if (l && !installed) l.hidden = false;
}
