// Runs the bundled background job (www/runner.js) under Node with stand-ins for the runner's device APIs, against
// the live sources: what would the phone schedule right now?
//   node tools/dry_run.mjs [lat lon] [--event check|test|status] [--cfg '{"issMinEl":10}']
// Default place: Griffith Observatory (the page's own default). Nothing is stored (the key-value store is in memory).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
const event = opt("--event") || "check", cfgArg = opt("--cfg");
const [lat, lon] = args.length >= 2 ? [+args[0], +args[1]] : [34.1184, -118.3004];

const kv = new Map(), handlers = {}, sent = [];
const ctx = {
  console, setTimeout, clearTimeout, setInterval, clearInterval, fetch, TextDecoder, TextEncoder, Intl, URLSearchParams,
  AbortController, Date, Math, JSON,
  CapacitorKV: { get: (k) => (kv.has(k) ? { value: kv.get(k) } : null), set: (k, v) => kv.set(k, v), remove: (k) => kv.delete(k) },
  CapacitorNotifications: { schedule: (l) => sent.push(...l) },
  CapacitorGeolocation: { getCurrentPosition: () => ({ latitude: lat, longitude: lon, accuracy: 1000 }) },
  CapacitorDevice: { getNetworkStatus: () => ({ connected: true, connectionType: "wifi" }) },
  addEventListener: (name, fn) => { handlers[name] = fn; },
};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, "..", "www", "runner.js"), "utf8"), ctx, { filename: "runner.js" });

const run = (name, a) => new Promise((res, rej) => handlers[name](res, rej, a));
if (cfgArg) await run("config", { cfg: JSON.parse(cfgArg) });
const t0 = Date.now();
const r = await run(event, event === "test" ? { inSec: 120 } : {});
console.log(JSON.stringify(r, null, 1).slice(0, 6000));
console.log(`\n${event}: ${Date.now() - t0} ms; notifications handed to the plugin:`);
for (const n of sent) console.log(` #${n.id} at ${n.scheduleAt} [${n.channelId}] ${n.title} | ${n.body}`);
