// Tonight's Sky heads-up icons, also used by a sister page (which serves it as /js/astroweb/heads.js): the
// weather warnings over the Moon, the forecast's own state (none / stale), and the 1 April UFO. No imports.
// heads-up icons above the Moon (stroked, 32 x 32)
export const HEAD_ICONS = {
  rain: '<svg viewBox="0 0 32 32" fill="none" stroke="#3ad1ff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M4 16 A12 12 0 0 1 28 16 Q25 13 22 16 Q19 13 16 16 Q13 13 10 16 Q7 13 4 16 Z"/><path d="M16 16 V26 a2.6 2.6 0 0 1 -5.2 0"/>'
    + '<path d="M16 4 V2.5"/></svg>',
  chilly: '<svg viewBox="0 0 32 32" fill="none" stroke="#ffb000" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
    + '<circle cx="16" cy="5.5" r="2.6"/><path d="M6.5 21 A9.5 11 0 0 1 25.5 21"/><rect x="5" y="21" width="22" height="6" rx="1.5"/>'
    + '<path d="M11 21 V26.5 M16 21 V26.5 M21 21 V26.5"/></svg>',
  cold: '<svg viewBox="0 0 32 32" fill="none" stroke="#9fd8ff" stroke-width="2.2" stroke-linecap="round">'
    + '<path d="M16 3 V29 M4.7 9.5 L27.3 22.5 M4.7 22.5 L27.3 9.5"/>'
    + '<path d="M12.5 5 L16 8 L19.5 5 M12.5 27 L16 24 L19.5 27 M4.2 14 L8.6 12 L7.8 7.6 M27.8 18 L23.4 20 L24.2 24.4'
    + ' M4.2 18 L8.6 20 L7.8 24.4 M27.8 14 L23.4 12 L24.2 7.6"/></svg>',
  fog: '<svg viewBox="0 0 32 32" fill="none" stroke="#8fa3c8" stroke-width="2.2" stroke-linecap="round">'
    + '<path d="M4 9 q4 -3 8 0 t8 0 t8 0 M4 16 q4 -3 8 0 t8 0 t8 0 M4 23 q4 -3 8 0 t8 0 t8 0"/></svg>',
  cirrus: '<svg viewBox="0 0 32 32" fill="none" stroke="#c8d4e6" stroke-width="2" stroke-linecap="round">'
    + '<path d="M3 11 Q12 5 24 7 q4 .8 3 4 M6 18 Q15 13 26 15 M3 25 Q11 21 20 22 q4 .5 4 3"/></svg>',
  wind: '<svg viewBox="0 0 32 32" fill="none" stroke="#e8eef5" stroke-width="2.2" stroke-linecap="round">'
    + '<path d="M3 12 H20 a4 4 0 1 0 -4 -4 M3 18 H25 a4 4 0 1 1 -4 4 M3 24 H12"/></svg>',
  smoke: '<svg viewBox="0 0 32 32" fill="none" stroke="#c9a26a" stroke-width="2.2" stroke-linecap="round">'
    + '<path d="M9 29 c-4 -5 4 -8 0 -13 c-3 -4 2 -7 0 -11 M17 29 c-4 -5 4 -8 0 -13 c-3 -4 2 -7 0 -11 M25 29 c-4 -5 4 -8 0 -13"/></svg>',
  // the forecast itself: none (failed, still loading, or this night is past its end) / more than STALE_S old
  wxnone: '<svg viewBox="0 0 32 32" fill="none" stroke="#8fa3c8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M9 25 H23.5 a5.5 5.5 0 0 0 0.6 -11 a8.2 8.2 0 0 0 -15.6 -1.6 A6.3 6.3 0 0 0 9 25 Z"/>'
    + '<path d="M13.6 14.6 a2.6 2.6 0 1 1 3.6 2.4 c-1 .5 -1.2 1 -1.2 2.1"/><path d="M16 22.2 v0.1" stroke-width="2.8"/></svg>',
  wxstale: '<svg viewBox="0 0 32 32" fill="none" stroke="#8fa3c8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M6.5 21 H19.5 a4.8 4.8 0 0 0 0.5 -9.6 a7.2 7.2 0 0 0 -13.7 -1.4 A5.5 5.5 0 0 0 6.5 21 Z"/>'
    + '<circle cx="23" cy="23" r="6.8" fill="#000" stroke="#ffb000"/><path d="M23 19.6 V23 L25.4 24.6" stroke="#ffb000"/></svg>',
  // 1 April only
  ufo: '<svg viewBox="0 0 32 32" fill="none" stroke="#7dff9a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M10.5 14.5 a5.5 5.5 0 0 1 11 0"/><ellipse cx="16" cy="16.5" rx="13" ry="3.8"/>'
    + '<path d="M9 16.6 v0.1 M16 17.6 v0.1 M23 16.6 v0.1" stroke-width="2.6"/>'
    + '<path d="M12.5 21.5 L9.5 29 M19.5 21.5 L22.5 29" stroke-dasharray="2 2.4" opacity=".7"/></svg>',
};

export const STALE_S = 3 * 3600;          // a forecast older than this gets "?" marks (scores and best time) and the clock cloud

/** The forecast for a night: "none" (no forecast yet / failed / none of it covers this night), "stale" (fetched more
 *  than STALE_S ago, e.g. offline) or "ok". wx: forecastSeries() or null; realNow: the real clock, unix s. */
export function forecastState(wx, night, realNow) {
  if (!wx?.t?.length || !wx.t.some((t, i) => t + 3600 > night.start && t < night.end && wx.cloud?.[i] != null)) return "none";
  return wx.fetched && realNow - wx.fetched > STALE_S ? "stale" : "ok";
}

/** The heads-up icon for that state (null when it's ok). */
export function forecastHead(state, wx, realNow) {
  if (state === "none") return { icon: "wxnone", tip: wx?.t?.length ? "No forecast this far ahead: scored as if clear"
    : "No weather forecast (yet): scored as if clear" };
  if (state === "stale") return { icon: "wxstale", tip: `Forecast ${Math.round((realNow - wx.fetched) / 3600)} h old (offline?)` };
  return null;
}

// 1 April: a UFO all day (web only). One line per page load; the hat one only in hat weather.
const UFO_TIPS = ["Hot singles in your area. They've come a long way.", "Probe forecast: increasingly likely.",
  "Unidentified, but very interested in you.", "Nothing to see here, folks!"];
const UFO_HAT = "Abduction risk: elevated. Wear the hat.";
const ufoPick = Math.random();
/** {icon: "ufo", tip} on 1 April (local date in zone) when the device's own date is 1 April too, else null. low: the night's wind-chill low (°F) or null. */
export function aprilHead(now, zone, low) {
  let md;
  try { md = new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "numeric", day: "numeric" }).format(new Date(now * 1000)); }
  catch { md = ""; }
  if (md !== "4/1") return null;
  const dev = new Date();                    // and it has to really be 1 April on this device (no peeking ahead)
  if (dev.getMonth() !== 3 || dev.getDate() !== 1) return null;
  const tips = low != null && low >= 30 && low < 48 ? [...UFO_TIPS, UFO_HAT] : UFO_TIPS;
  return { icon: "ufo", tip: tips[Math.floor(ufoPick * tips.length)] };
}

/** Heads-up for the night (or what's left of it), in this order: rain or snow worth more than a trace; fog in the
 *  forecast wording; thin high cloud (cirrus: the forecast's high-only cloud 40% or more, when it has the layers); gusts of 25 mph or more (a shaky tripod); smoke or dust (aerosol optical depth 0.4 or more); how
 *  cold it will feel (NWS wind chill; under 48°F a hat, under 30°F a snowflake). wx: forecastSeries(), air:
 *  airSeries() or null, fmt: unix -> "HH:MM". [{icon, tip}] */
export function headsUp(wx, air, night, now, fmt) {
  const a = Math.max(night.start, now), b = night.end;
  const ks = wx.t.map((t, i) => (t + 3600 > a && t < b ? i : -1)).filter((i) => i >= 0);
  if (!ks.length) return { items: [], low: null };
  const out = [];
  const tail = [];                                   // the cold one goes last
  const inch = ks.reduce((sum, i) => sum + (wx.qpf?.[i] || 0), 0) / 25.4;
  if (inch >= 0.01) {
    const n = {};
    for (const i of ks) if (wx.ptype?.[i]) n[wx.ptype[i]] = (n[wx.ptype[i]] || 0) + 1;
    const top = Object.keys(n).sort((x, y) => n[y] - n[x])[0];
    const cold = Math.min(...ks.map((i) => wx.temp[i] ?? 99)) <= 0;
    const kind = n.thunderstorms ? "thunderstorms" : top || (cold ? "snow" : "rain");
    const size = inch < 0.1 ? "light" : inch < 0.5 ? "moderate" : "heavy";
    const pop = Math.max(0, ...ks.map((i) => wx.pop[i] ?? 0));
    const what = kind === "thunderstorms" ? `Thunderstorms, ${size} rain` : `${size.charAt(0).toUpperCase() + size.slice(1)} ${kind}`;
    out.push({ icon: "rain", tip: `${what} · about ${inch < 0.1 ? inch.toFixed(2) : inch.toFixed(1)} in of water · ${Math.round(pop)}% chance` });
  }
  let low = Infinity;
  for (const i of ks) {
    if (wx.temp[i] == null) continue;
    const F = wx.temp[i] * 9 / 5 + 32, V = (wx.wind[i] ?? 0) * 0.621371;
    low = Math.min(low, F <= 50 && V >= 3 ? 35.74 + 0.6215 * F - 35.75 * V ** 0.16 + 0.4275 * F * V ** 0.16 : F);
  }
  if (low < 30) tail.push({ icon: "cold", tip: `${Math.round(low)}°F with wind chill. Are you serious?` });
  else if (low < 48) tail.push({ icon: "chilly", tip: `${Math.round(low)}°F with wind chill` });
  const fogK = ks.filter((i) => (wx.fog?.[i] || 0) > 0);
  if (fogK.length) {
    const thick = fogK.some((i) => wx.fog[i] >= 2);
    out.push({ icon: "fog", tip: `${thick ? "Fog" : "Patchy fog possible"} from ${fmt(Math.max(a, wx.t[fogK[0]]))}` });
  }
  if (wx.hi) {
    const ci = ks.filter((i) => wx.hi[i] != null && wx.hi[i] - (wx.lomid?.[i] ?? 0) >= 40);
    if (ci.length) {
      const top = Math.max(...ci.map((i) => wx.hi[i]));
      out.push({ icon: "cirrus", tip: `Thin high cloud (cirrus) up to ${Math.round(top)}% from ${fmt(Math.max(a, wx.t[ci[0]]))}: dims faint stars` });
    }
  }
  let gi = -1;
  for (const i of ks) if ((wx.gust?.[i] ?? 0) > (gi < 0 ? 0 : wx.gust[gi])) gi = i;
  if (gi >= 0 && wx.gust[gi] * 0.621371 >= 25) {
    out.push({ icon: "wind", tip: `Gusts to ${Math.round(wx.gust[gi] * 0.621371)} mph around ${fmt(Math.max(a, wx.t[gi]))}` });
  }
  if (air?.t) {
    const ai = air.t.map((t, i) => (t + 3600 > a && t < b && air.aod[i] != null ? i : -1)).filter((i) => i >= 0);
    const aod = ai.length ? Math.max(...ai.map((i) => air.aod[i])) : 0;
    if (aod >= 0.4) out.push({ icon: "smoke", tip: `${aod >= 1 ? "Thick smoke or dust" : "Smoky or dusty"} · AOD up to ${aod.toFixed(1)}` });
  }
  return { items: [...out, ...tail], low: Number.isFinite(low) ? low : null };
}

