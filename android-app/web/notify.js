// Tonight's Sky App only: the "Notifications" panel. Added to the page's index.html by tools/build_www.mjs; does
// nothing unless it runs inside the Android app (window.Capacitor). The alerts themselves are worked out by the
// background job (runner/runner.js, the page's own code bundled); this panel only sets it up and shows what it did.
const Cap = window.Capacitor;
if (Cap?.isNativePlatform?.() && Cap.getPlatform?.() === "android") init();

function init() {
  // no bundler here, so no @capacitor/core: call the native bridge directly (plugin.method(options) -> Promise)
  const plugin = (name) => new Proxy({}, { get: (_, m) => (opt = {}) => Cap.nativePromise(name, m, opt) });
  const BR = plugin("CapacitorBackgroundRunner");
  const SKY = plugin("SkyApp");
  const LABEL = "com.unclemoke.tonightssky.check";
  const SITE = "https://astro.unclemoke.com/";
  const run = (event, details = {}) => BR.dispatchEvent({ label: LABEL, event, details });
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const hm = (t) => { const d = new Date(t * 1000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const day = (t) => new Date(t * 1000).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  let cfg = null, st = null, log = null, busy = "";

  // ---- the page's own links that need the website: "Add to calendar" (the Worker's api/ics) opens in the browser
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href^='api/ics']");
    if (!a) return;
    e.preventDefault();
    SKY.openUrl({ url: SITE + a.getAttribute("href") }).catch(() => window.open(SITE + a.getAttribute("href"), "_blank"));
  }, true);

  // ---- the page's place: a device position is passed on (the background job's fallback when it can't get one)
  let lastPos = 0;
  const onPlace = () => {
    const p = window.tonightsSkyPlace;
    if (p?.how === "device" && Date.now() - lastPos > 10 * 60e3) {
      lastPos = Date.now();
      run("config", { pos: { lat: p.lat, lon: p.lon } }).catch(() => {});
    }
    if (dlg.open) draw();
  };
  window.addEventListener("tonightsskyplace", onPlace);

  // ---- the panel's button, with "check for update", under the page's intro line
  const bar = document.createElement("div");
  bar.id = "app-row";
  const btn = document.createElement("button");
  btn.id = "notify-btn"; btn.type = "button"; btn.textContent = "🔔 Notifications";
  const upd = document.createElement("button");
  upd.id = "update-btn"; upd.type = "button"; upd.textContent = "Check for update";
  bar.append(btn, upd);
  const lead = document.querySelector("#intro .lead");
  if (lead) lead.after(bar); else document.querySelector("footer")?.prepend(bar);

  // the site keeps download/version.json next to the APK ({versionCode, versionName, apk}); fetched natively
  // (CapacitorHttp), since the app's page isn't on the site's origin. A newer one: the button downloads it in the
  // browser, and Android installs it over this one (same key), keeping the settings.
  let newer = null;
  async function checkUpdate(quietly) {
    if (!quietly) upd.textContent = "Checking…";
    try {
      const me = await SKY.status();
      const r = await Cap.nativePromise("CapacitorHttp", "get", { url: `${SITE}download/version.json?t=${Date.now()}`, headers: {}, responseType: "json" });
      const v = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
      localStorage.setItem("app:updT", String(Date.now()));
      if (r.status === 200 && v && +v.versionCode > +me.versionCode) {
        newer = v;
        upd.textContent = `⬇ Update to ${v.versionName}`;
        upd.classList.add("ready");
      } else if (!quietly) upd.textContent = `Up to date (${me.versionName})`;
    } catch { if (!quietly) upd.textContent = "Couldn't check (offline?)"; }
  }
  upd.addEventListener("click", () => {
    if (newer) SKY.openUrl({ url: `${SITE}download/${newer.apk || "tonights-sky-app.apk"}` }).catch(() => {});
    else checkUpdate(false);
  });
  if (Date.now() - +(localStorage.getItem("app:updT") || 0) > 12 * 3600e3) setTimeout(() => checkUpdate(true), 4000);
  const dlg = document.createElement("dialog");
  dlg.id = "notifydlg";
  document.body.appendChild(dlg);
  btn.addEventListener("click", open);
  if (/[?&]notify\b/.test(location.search)) setTimeout(open, 800);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && dlg.open) refresh(); });

  async function open() {
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
    draw();
    await refresh();
  }
  const close = () => { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); };

  async function refresh() {
    try { st = await SKY.status(); } catch (ex) { st = { error: String(ex.message || ex) }; }
    try { const r = await run("status"); cfg = r.cfg; log = r.log; } catch (ex) { log = { error: String(ex.message || ex) }; }
    draw();
  }

  async function save(patch, runNow = false) {
    cfg = { ...cfg, ...patch };
    busy = runNow ? "Checking…" : "";
    draw();
    try { const r = await run("config", { cfg: patch, run: runNow }); cfg = r.cfg; if (r.log) log = r.log; }
    catch (ex) { log = { ...(log || {}), error: String(ex.message || ex) }; }
    busy = ""; draw();
  }

  const row = (ok, text, fix, fixLabel, warn = false) =>
    `<div class="nrow ${ok ? "ok" : warn ? "warn" : "bad"}"><span class="mk">${ok ? "✓" : warn ? "!" : "✗"}</span><span class="tx">${text}</span>`
    + (!ok && fix ? `<button type="button" data-fix="${fix}">${fixLabel}</button>` : "") + "</div>";

  function checklist() {
    if (!st) return "<p class='dim'>Checking this phone's settings…</p>";
    if (st.error) return `<p class="bad">${esc(st.error)}</p>`;
    const dev = cfg?.where !== "fixed";
    let h = row(st.notifications, "Notifications allowed", "notif", "Allow");
    h += row(st.exactAlarms, "Alerts at exact times", "exact", "Allow");
    h += row(st.batteryUnrestricted, "Battery: not optimized (so the checks keep running)", "battery", "Don't optimize");
    if (st.backgroundRestricted) h += row(false, "Background use is restricted for this app", "app", "App settings");
    if (dev) {
      h += row(st.location, "Location allowed", "loc", "Allow");
      h += row(st.backgroundLocation, "Location “Allow all the time” (for checks while the app is closed)", "bgloc", "Open");
      if (!st.locationOn) h += row(false, "Location is switched off on the phone", "locset", "Settings", true);
    }
    if (st.duraSpeed) {          // Android won't tell an app what DuraSpeed thinks of it: the user says when it's set
      h += localStorage.getItem("app:duraOk") === "1"
        ? row(true, "DuraSpeed: set (you said so; the app can't check this one)")
        : `<div class="nrow warn"><span class="mk">!</span><span class="tx">This phone has <b>DuraSpeed</b>, which can stop
            background apps. In it, switch <i>Tonight's Sky App</i> on (DuraSpeed off for the whole phone is fine too). The
            app can't check this one: tap Done once it's set.</span>
            <button type="button" data-fix="dura">Open DuraSpeed</button><button type="button" data-fix="duraok">Done</button></div>`;
    }
    if (st.standbyBucket && /rare|restricted|never/.test(st.standbyBucket)) {
      h += row(false, `Android rates this app “${st.standbyBucket}”, so its checks may run only every few hours. Opening the app now and then helps.`, null, "", true);
    }
    return h;
  }

  const sel = (key, opts, cur) => `<select data-k="${key}">${opts.map(([v, l]) => `<option value="${v}"${+v === +cur || v === cur ? " selected" : ""}>${l}</option>`).join("")}</select>`;
  // the two groups' checkboxes, kind by kind (alerts.js ITEMS; keys d<Item> / m<Item>). Moment-of items that can go
  // off at any hour ("late") turn red when on, with a warning.
  const KINDS = [
    ["Rocket launch", [["jellyDusk", "Jellyfish, dusk"], ["jellyDawn", "Jellyfish, dawn", 1], ["launchOther", "All others", 1]]],
    ["ISS", [["issDusk", "Dusk"], ["issDawn", "Dawn", 1]]],
    ["Starlink train", [["trainDusk", "Dusk"], ["trainDawn", "Dawn", 1]]],
    ["Aurora", [["auroraEye", "Naked eye overhead likely", 1], ["auroraCam", "Camera visible at horizon possible", 1]]],
  ];
  const LEADS = [1, 5, 15, 30];                                      // alerts.js LEADS
  const keyOf = (g, item) => g + item.charAt(0).toUpperCase() + item.slice(1);
  function group(g) {
    // the Kp each aurora kind needs where the last check looked (runner.js log.bars, from alerts.js auroraBars)
    const kp = (item) => (item.startsWith("aurora") && log?.bars
      ? ` <span class="dim">(Kp ${log.bars[item === "auroraEye" ? "eye" : "cam"].toFixed(1)}${item === "auroraEye" && log.bars.top ? ", the top of the scale" : ""})</span>` : "");
    return KINDS.map(([name, items]) => {
      let mad = false;
      const boxes = items.map(([item, label, late]) => {
        const k = keyOf(g, item), on = !!cfg?.[k], insane = g === "m" && late && on;
        mad ||= insane;
        return `<label class="nchip${insane ? " insane" : ""}"><input type="checkbox" data-k="${k}"${on ? " checked" : ""}> <span>${label}${kp(item)}</span></label>`;
      }).join("");
      return `<div class="nkind"><div class="kn">${name}</div><div class="kb">${boxes}${mad ? '<b class="insanew">May alert at insane times!</b>' : ""}</div></div>`;
    }).join("");
  }

  function settings() {
    if (!cfg) return "";
    const p = window.tonightsSkyPlace, f = cfg.fixed;
    const ll = (x) => `${Math.abs(x.lat).toFixed(2)}° ${x.lat >= 0 ? "N" : "S"}, ${Math.abs(x.lon).toFixed(2)}° ${x.lon >= 0 ? "E" : "W"}`;
    const pageName = p ? esc(p.name || document.getElementById("place")?.textContent || ll(p)) : "";
    return `
      <label class="nopt master"><input type="checkbox" data-k="on"${cfg.on ? " checked" : ""}> <span><b>Alerts on</b></span></label>
      <h3>Where</h3>
      <label class="nopt"><input type="radio" name="nwhere" value="device"${cfg.where !== "fixed" ? " checked" : ""}> <span>Where the phone is</span></label>
      <label class="nopt"><input type="radio" name="nwhere" value="fixed"${cfg.where === "fixed" ? " checked" : ""}> <span>A fixed place: ${f ? `<b>${esc(f.name || ll(f))}</b>` : "<i>none yet</i>"}</span></label>
      ${p ? `<button type="button" class="small" data-act="fixhere">Use the page's place${pageName ? `: ${pageName}` : ""}</button>` : ""}
      <h3>Evening digest</h3>
      <p class="gdesc">Sent about an hour before sunset if any of these are predicted to be visible to you that night (dawn
        included). Open the app then to add the ones you want to your calendar.</p>
      ${group("d")}
      <h3>Moment of</h3>
      <p class="gdesc">Sent only shortly before the sight itself, if it's likely visible to you: your cue to head outside
        and look up! ${sel("lead", LEADS.map((m) => [m, String(m)]), cfg.lead)} ${cfg.lead === 1 ? "minute" : "minutes"} before
        (aurora: at nautical dusk, when the Sun is 12° down, or later that night when the live Kp reaches the threshold,
        NOAA's aurora model gives a good chance within sight, or a strong solar wind arrives with Kp close; at most one
        alert of each type per night).</p>
      ${group("m")}
      <h3>What counts</h3>
      <div class="sub2 flat">Jellyfish launches: twilight ones worth at least ${sel("launchMin", [[1, "1 point: any twilight launch"], [1.5, "1.5: noteworthy"], [3, "3: the best ones"]], cfg.launchMin)}</div>
      <div class="sub2 flat">ISS: ${sel("issMinEl", [[30, "30°+ high"], [40, "40°+ high"], [60, "60°+ high"]], cfg.issMinEl)} ${sel("issMaxMag", [[-2, "magnitude −2 or brighter"], [-2.5, "−2.5 or brighter"], [-3, "−3 or brighter"]], cfg.issMaxMag)}</div>
      <div class="sub2 flat dim">Dawn means after the middle of the night. Starlink trains are best effort: their times
        are predicted from SpaceX's early orbits and haven't been checked against a real train yet.</div>
      <h3>Home screen</h3>
      <label class="nopt"><input type="checkbox" data-moon${st?.moonIcon ? " checked" : ""}> <span>Icon shows tonight's Moon phase (changes when you leave the app; some launchers move the icon off the home screen when it changes: then it's still in the app list)</span></label>`;
  }

  function lastRun() {
    if (busy) return `<p class="dim">${busy}</p>`;
    if (!log) return "<p class='dim'>No check yet. The first runs about 30 minutes after you leave the app, or tap Check now.</p>";
    if (log.error) return `<p class="bad">${esc(log.error)}</p>`;
    if (log.off) return `<p class="dim">Alerts are off (${day(log.t)} ${hm(log.t)}).</p>`;
    const pl = log.place ? `${esc(log.place.name || `${log.place.lat}, ${log.place.lon}`)} (${esc(log.place.how)})` : "no place";
    const items = (log.scheduled || []).map((s) => `<li><b>${day(s.at)} ${hm(s.at)}</b> ${esc(s.title)}<div class="dim">${esc(s.body)}</div></li>`).join("");
    const data = log.data ? Object.entries(log.data).map(([k, v]) => `${k}: ${esc(v ?? "—")}`).join(" · ") : "";
    return `<p>Last check ${day(log.t)} ${hm(log.t)} (${esc(log.why)}${log.ms ? `, ${(log.ms / 1000).toFixed(1)} s` : ""}) for ${pl}.</p>
      ${items ? `<p>Alerts set:</p><ul class="nlist">${items}</ul>` : "<p>Nothing rare coming up: no alerts set.</p>"}
      <details><summary>Details</summary><p class="dim">${data}</p><ul class="dim small">${(log.notes || []).map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>`;
  }

  function draw() {
    dlg.innerHTML = `
      <button class="close" type="button" aria-label="Close" data-act="close">×</button>
      <h2>Notifications</h2>
      <p class="dim">Alerts for rare sights only: an evening digest, and a heads-up just before. This phone works them out itself about
        every 30 minutes, from the same sources as the page; nothing about you is sent anywhere.</p>
      <div class="nchecks">${checklist()}</div>
      ${settings()}
      <h3>Test</h3>
      <div class="row2"><button type="button" data-act="test">Send a test now</button>
        <button type="button" data-act="test2">Test in 2 minutes</button>
        <button type="button" data-act="check" class="primary">Check now</button></div>
      <div id="ntestmsg" class="dim"></div>
      <h3>Last check</h3>
      <div class="nlog">${lastRun()}</div>
      <p class="dim small">App ${esc(st?.release ? `on Android ${st.release}, ${st.maker} ${st.model}` : "")}.
        More: <a href="about.html#app">About → the Android app</a>.</p>`;
  }

  dlg.addEventListener("change", (e) => {
    const t = e.target;
    if (t.name === "nwhere") { save({ where: t.value }, true); return; }
    if (t.hasAttribute("data-moon")) { SKY.setMoonIcon({ on: t.checked }).then((s) => { st = s; draw(); }); return; }
    const k = t.dataset.k;
    if (!k) return;
    save({ [k]: t.type === "checkbox" ? t.checked : +t.value }, t.type === "checkbox");
  });

  const msg = (s) => { const m = $("ntestmsg"); if (m) m.textContent = s; };
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const act = b.dataset.act, fix = b.dataset.fix;
    try {
      if (act === "close") close();
      else if (act === "test") { await ensureNotif(); await run("test", {}); msg("Sent: look at the notification shade."); }
      else if (act === "test2") {
        await ensureNotif();
        const r = await run("test", { inSec: 120 });
        msg(`Set for ${hm(r.at)}. Turn the screen off now; it should arrive anyway.`);
      } else if (act === "check") { busy = "Checking…"; draw(); const r = await run("check", { why: "Check now" }); log = r.log; busy = ""; draw(); }
      else if (act === "fixhere") {
        const p = window.tonightsSkyPlace;
        if (p) await save({ fixed: { lat: p.lat, lon: p.lon, name: p.name || document.getElementById("place")?.textContent || "" }, where: "fixed" }, true);
      } else if (fix === "notif") { st = await SKY.requestNotifications(); draw(); if (!st.notifications) await SKY.openNotificationSettings(); }
      else if (fix === "exact") await SKY.openExactAlarmSettings();
      else if (fix === "battery") await SKY.openBatterySettings();
      else if (fix === "app") await SKY.openAppSettings();
      else if (fix === "loc") { st = await SKY.requestLocation(); draw(); }
      else if (fix === "bgloc") { try { st = await SKY.requestBackgroundLocation(); draw(); } catch { await SKY.openAppSettings(); } }
      else if (fix === "locset") await SKY.openLocationSettings();
      else if (fix === "dura") {
        const r = await SKY.openDuraSpeed();
        if (r?.opened === "settings") msg("DuraSpeed has no screen of its own here: find it in the Settings list (or search Settings for DuraSpeed).");
      } else if (fix === "duraok") { localStorage.setItem("app:duraOk", "1"); draw(); }
    } catch (ex) { busy = ""; msg(String(ex.message || ex)); }
  });

  async function ensureNotif() {
    if (st && !st.notifications) { st = await SKY.requestNotifications(); draw(); }
  }

  // first start: ask for notifications once, so the first alert isn't lost
  if (!localStorage.getItem("app:asked")) {
    localStorage.setItem("app:asked", "1");
    SKY.requestNotifications().catch(() => {});
  }
}
