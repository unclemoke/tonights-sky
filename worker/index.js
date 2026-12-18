// Optional Cloudflare Worker for Tonight's Sky. It serves the static site (the "assets" folder in wrangler.jsonc)
// and adds two small endpoints the page uses when they exist:
//   api/where    a rough position from the visitor's internet address, from Cloudflare's own request data
//                (request.cf): no third-party service, nothing stored. City-level at best, sometimes far off.
//   api/comets   JPL's Small-Body Database query for comets that could get bright, relayed because JPL's API
//                doesn't allow requests from browsers. Cached by Cloudflare for a day, so JPL sees one request a day.
//   api/ics      one event as a calendar file (with a reminder), built from the link's own text: nothing stored.
//                Served from here rather than made in the page because phones open a real URL in their calendar.
// Without this Worker (any plain static host) the page falls back to the default place and to data/comets.json.

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/api/where")) return where(request);
    if (url.pathname.endsWith("/api/comets")) return comets(ctx);
    if (url.pathname.endsWith("/api/ics")) return ics(url);
    return env.ASSETS.fetch(request);
  },
};

function where(request) {
  const cf = request.cf || {};
  const body = {
    lat: cf.latitude != null ? Number(cf.latitude) : null,
    lon: cf.longitude != null ? Number(cf.longitude) : null,
    city: cf.city || "", region: cf.region || "", country: cf.country || "", timezone: cf.timezone || "",
  };
  return new Response(JSON.stringify(body), { headers: { ...JSON_HEADERS, "cache-control": "private, no-store" } });
}

async function comets(ctx) {
  const cache = caches.default;
  const day = new Date().toISOString().slice(0, 10);
  const key = new Request(`https://tonights-sky.invalid/api/comets/${day}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  const jd = Date.now() / 86400000 + 2440587.5;
  const cdata = JSON.stringify({ AND: ["q|LT|2.5", "M1|LT|14", `tp|RG|${(jd - 150).toFixed(1)}|${(jd + 150).toFixed(1)}`] });
  const q = new URLSearchParams({ fields: "full_name,e,q,tp,om,w,i,M1,K1", "sb-kind": "c", "sb-cdata": cdata });
  let r;
  try {
    r = await fetch(`https://ssd-api.jpl.nasa.gov/sbdb_query.api?${q}`, { headers: { "user-agent": "tonights-sky-worker/1" } });
  } catch {
    return new Response(JSON.stringify({ error: "JPL unreachable" }), { status: 502, headers: JSON_HEADERS });
  }
  if (!r.ok) return new Response(JSON.stringify({ error: `JPL said ${r.status}` }), { status: 502, headers: JSON_HEADERS });
  const d = await r.json();
  const out = [];
  for (const row of d.data || []) {
    const [name, e, qq, tp, om, w, i, m1, k1] = row;
    const c = { name: String(name).trim(), e: +e, q: +qq, tp: +tp, om: +om, w: +w, i: +i, M1: +m1, K1: k1 == null ? 10 : +k1 };
    if ([c.e, c.q, c.tp, c.om, c.w, c.i, c.M1, c.K1].every(Number.isFinite)) out.push(c);
  }
  const res = new Response(JSON.stringify({ asof: day, source: "JPL Small-Body Database", comets: out }),
    { headers: { ...JSON_HEADERS, "cache-control": "public, max-age=86400" } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// ------------------------------------------------------------------ calendar file
// ?t=start (Unix s) &d=minutes &title= &desc= &a=reminder minutes before &uid= &url=
function ics(url) {
  const q = url.searchParams, now = Date.now() / 1000;
  const t = Number(q.get("t")), d = Math.min(240, Math.max(5, Number(q.get("d")) || 15));
  const alarm = Math.min(120, Math.max(0, Number(q.get("a")) || 20));
  if (!Number.isFinite(t) || Math.abs(t - now) > 400 * 86400) return new Response("bad time", { status: 400 });
  const title = (q.get("title") || "Sky event").slice(0, 120), desc = (q.get("desc") || "").slice(0, 1500);
  const uid = (q.get("uid") || `${Math.round(t)}`).replace(/[^\w.-]/g, "").slice(0, 80) + "@tonights-sky";
  const link = /^https:\/\//.test(q.get("url") || "") ? q.get("url").slice(0, 300) : "";
  const stamp = (s) => new Date(s * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
  // lines longer than 75 bytes are folded (RFC 5545 3.1); split between characters, never inside one
  const fold = (line) => {
    const enc = new TextEncoder(), out = [];
    let cur = "", n = 0;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; n = 0; }
      cur += ch; n += b;
    }
    out.push(cur);
    return out.join("\r\n ");
  };
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tonight's Sky//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(t)}`, `DTEND:${stamp(t + d * 60)}`,
    `SUMMARY:${esc(title)}`];
  if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
  if (link) lines.push(`URL:${link}`);
  if (alarm) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(title)}`, `TRIGGER:-PT${Math.round(alarm)}M`, "END:VALARM");
  lines.push("END:VEVENT", "END:VCALENDAR");
  const name = title.replace(/[^\w -]/g, "").trim().replace(/\s+/g, "-").slice(0, 40) || "event";
  return new Response(lines.map(fold).join("\r\n") + "\r\n", { headers: {
    "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="${name}.ics"`,
    "cache-control": "private, no-store" } });
}
