// What the page's modules expect from a browser, for the background runner's engine (QuickJS inside
// @capacitor/background-runner: no localStorage, no Intl, no URLSearchParams, no AbortController, and a fetch with no
// timeout). Only defined when missing, so the same bundle also runs under Node for the tests.
/* global CapacitorKV */
const G = globalThis;

// localStorage -> the runner's key-value store (Android SharedPreferences, kept between runs)
if (typeof G.localStorage === "undefined" && typeof CapacitorKV !== "undefined") {
  const val = (r) => (r == null ? null : typeof r === "string" ? r : r.value ?? null);
  G.localStorage = {
    getItem: (k) => { try { return val(CapacitorKV.get(k)); } catch { return null; } },
    setItem: (k, v) => CapacitorKV.set(k, String(v)),
    removeItem: (k) => CapacitorKV.remove(k),
  };
}

// AbortController: fetch here can't be cancelled; the timeout race below does the job instead
if (typeof G.AbortController === "undefined") {
  G.AbortController = class { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } };
}

// fetch: a time limit (the native one has none), a User-Agent (api.weather.gov wants one), and HTTP errors as
// statuses where the engine throws instead
if (typeof G.fetch === "function" && typeof CapacitorKV !== "undefined") {
  const nativeFetch = G.fetch;
  G.fetch = (url, opt = {}) => {
    const headers = { "User-Agent": "TonightsSkyApp/1.0 (Android)", ...(opt.headers || {}) };
    const p = nativeFetch(String(url), { method: opt.method || "GET", headers, body: opt.body }).then((r) => {
      const status = typeof r.status === "number" ? r.status : 200;
      return { status, ok: r.ok ?? (status >= 200 && status < 300), text: () => r.text(),
        json: async () => (typeof r.json === "function" ? r.json() : JSON.parse(await r.text())) };
    }, (ex) => {
      // the engine's fetch (HttpURLConnection) throws on HTTP errors, often with just the URL as the message
      const m = String(ex?.message || ex);
      const code = /response code: (\d+)/.exec(m)?.[1];
      if (code) return { status: +code, ok: false, text: async () => "", json: async () => ({}) };
      throw new TypeError(m.startsWith("http") ? "refused or not found" : m.slice(0, 100));
    });
    const tm = new Promise((_, rej) => setTimeout(() => rej(new TypeError("timed out")), 45000));
    return Promise.race([p, tm]);
  };
}

// URLSearchParams: just enough for online.js (built from an object, then toString)
if (typeof G.URLSearchParams === "undefined") {
  G.URLSearchParams = class {
    constructor(init) {
      this.p = [];
      if (init && typeof init === "object") for (const [k, v] of Object.entries(init)) this.p.push([k, String(v)]);
      else if (typeof init === "string") {
        for (const kv of init.replace(/^\?/, "").split("&").filter(Boolean)) {
          const i = kv.indexOf("=");
          this.p.push(i < 0 ? [decodeURIComponent(kv), ""] : [decodeURIComponent(kv.slice(0, i)), decodeURIComponent(kv.slice(i + 1))]);
        }
      }
    }
    get(k) { const e = this.p.find(([a]) => a === k); return e ? e[1] : null; }
    set(k, v) { this.p = this.p.filter(([a]) => a !== k); this.p.push([k, String(v)]); }
    toString() { return this.p.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&"); }
  };
}

// Intl.DateTimeFormat: the phone's own time zone only (the alerts are for where the phone is, read on the phone).
// tz.js asks for parts in a named zone; here every zone name means "this phone's zone".
if (typeof G.Intl === "undefined") {
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  class DTF {
    constructor(_loc, o = {}) { this.o = o; }
    formatToParts(d) {
      const off = -d.getTimezoneOffset(), a = Math.abs(off);
      const name = `GMT${off < 0 ? "-" : "+"}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, "0")}` : ""}`;
      return [["weekday", WD[d.getDay()]], ["month", d.getMonth() + 1], ["day", d.getDate()], ["year", d.getFullYear()],
        ["hour", d.getHours()], ["minute", d.getMinutes()], ["second", d.getSeconds()], ["timeZoneName", name]]
        .map(([type, v]) => ({ type, value: String(v) }));
    }
    format(d) { const p = Object.fromEntries(this.formatToParts(d).map((x) => [x.type, x.value])); return `${p.month}/${p.day}`; }
    resolvedOptions() { return { timeZone: "local", locale: "en-US" }; }
  }
  G.Intl = { DateTimeFormat: function DateTimeFormat(loc, o) { return new DTF(loc, o); } };   // callable with or without new
}
