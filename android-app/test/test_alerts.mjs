// Checks the alert rules (runner/alerts.js) with canned data: node test/test_alerts.mjs
import fs from "node:fs";
import * as A from "../../site/js/astrocalc.js";
import * as SKY from "../../site/js/sky.js";
import * as O from "../../site/js/online.js";
import { wanted, reconcile, idOf, LAUNCH_MOVED, auroraBars, migrate, ITEMS, keyOf } from "../runner/alerts.js";

let fails = 0, n = 0;
// settings with only the given items on (dJellyDusk, mIssDawn, ...), plus any other settings
const only = (...keys) => {
  const c = { v: 2 };
  for (const i of ITEMS) { c[keyOf("d", i)] = false; c[keyOf("m", i)] = false; }
  for (const k of keys) if (typeof k === "string") c[k] = true; else Object.assign(c, k);
  return c;
};
const ok = (c, msg) => { n++; if (!c) { fails++; console.log(`FAIL ${msg}`); } else console.log(`ok   ${msg}`); };

const P = { lat: 34.1184, lon: -118.3004, zone: "America/Los_Angeles" };            // Griffith Observatory
const VAN = { lat: 34.632, lon: -120.611 };                                          // Vandenberg SLC-4E
const t0 = Date.parse("2027-01-20T20:00:00Z") / 1000;                                // noon PST
const night = SKY.night(P.lat, P.lon, t0, P.zone);
// a T-0 with the Sun `dep` degrees down at the pad 5 min after launch, on the evening of `night`
const tWithSunDown = (dep) => {
  let t = night.start - 3600;
  while (-A.bodyAltAz("sun", t + 300, VAN.lat, VAN.lon).alt < dep) t += 60;
  return t;
};
const launch = (id, t, extra = {}) => ({ id, t, mission: `Test ${id}`, rocket: "Falcon 9 Block 5", status: "Go", precision: "Minute",
  loc_id: 11, pad_lat: VAN.lat, pad_lon: VAN.lon, ...extra });
const kpQuiet = { kp: 2, rows: [[night.start - 3 * 3600, 2], [night.start, 2.3], [night.start + 3 * 3600, 2]] };

// ---- launches (Moment of)
{
  const JD = only("mJellyDusk");
  const tj = tWithSunDown(8);
  const w = wanted(JD, P, t0, { launches: [launch("a", tj)], kp: kpQuiet });
  const L = w.find((x) => x.kind === "launch");
  ok(L && /jellyfish/.test(L.title) && L.at === tj - 1800, `jellyfish launch 8° down alerts 30 min before (${L?.title})`);
  ok(L && /look west|look west-northwest|look northwest/.test(L.body), `says where to look: ${L?.body}`);
  const L1 = wanted(only("mJellyDusk", { lead: 1 }), P, t0, { launches: [launch("a", tj)], kp: kpQuiet }).find((x) => x.kind === "launch");
  ok(L1 && L1.at === tj - 60, "lead 1 minute: alert a minute before T-0");
  const td = tWithSunDown(30) + 2 * 3600;
  ok(!wanted(JD, P, t0, { launches: [launch("b", td)], kp: kpQuiet }).some((x) => x.kind === "launch"),
    "a full-night launch is not a twilight launch: no jellyfish alert");
  const dark = wanted(only("mLaunchOther"), P, t0, { launches: [launch("b", td)], kp: kpQuiet }).find((x) => x.kind === "launch");
  ok(dark && !/jellyfish/.test(dark.title) && /in the dark/.test(dark.body), `... but an "other launch" one: ${dark?.body}`);
  const tday = night.start - 2 * 3600;
  ok(!wanted(JD, P, t0, { launches: [launch("c", tday)], kp: kpQuiet }).some((x) => x.kind === "launch"),
    "a daylight launch: no alert");
  ok(!wanted(only("mLaunchOther"), P, t0, { launches: [launch("c", tday)], kp: kpQuiet }).some((x) => x.kind === "launch"),
    "a daylight launch is no \"other launch\" either");
  ok(!wanted(only("mJellyDusk", { launchMin: 9 }), P, t0, { launches: [launch("a", tj)], kp: kpQuiet }).some((x) => x.kind === "launch"),
    "below the threshold: no alert");
  ok(!wanted(JD, P, t0, { launches: [launch("d", tj, { precision: "Day" })], kp: kpQuiet }).some((x) => x.kind === "launch"),
    "a launch known only to the day: no alert");
  // cloudy forecast all night: the launch's points drop (merit.js clear-sky factor for bright sights)
  const ts = Array.from({ length: 48 }, (_, k) => night.start - 6 * 3600 + k * 3600);
  const wx = { t: ts, cloud: ts.map(() => 100), temp: ts.map(() => 10), dew: ts.map(() => 0), pop: ts.map(() => 0),
    wind: ts.map(() => 5), gust: ts.map(() => 5), fog: ts.map(() => 0), fetched: t0 };
  ok(!wanted(JD, P, t0, { launches: [launch("a", tj)], kp: kpQuiet, wx }).some((x) => x.kind === "launch"),
    "overcast forecast: no launch alert");
  ok(!wanted(only("mLaunchOther"), P, t0, { launches: [launch("b", td)], kp: kpQuiet, wx }).some((x) => x.kind === "launch"),
    "overcast forecast: no other-launch alert");

  // reconcile: schedule, slip, move after sending, the other source, scrub
  const want1 = wanted(JD, P, t0, { launches: [launch("a", tj)], kp: kpQuiet });
  let r = reconcile(want1, null, t0);
  ok(r.schedule.length === 1 && r.schedule[0].id === idOf("l:a"), "scheduled once, with the launch's id");
  const want2 = wanted(JD, P, t0, { launches: [launch("a", tj + 600)], kp: kpQuiet });
  r = reconcile(want2, r.state, t0 + 600);
  ok(r.schedule.length === 1 && r.schedule[0].id === idOf("l:a") && r.schedule[0].at === Math.round(tj + 600 - 1800),
    "slips 10 min before the alert: same notification moved");
  const sent = reconcile(want2, r.state, tj + 600 - 1700).state;                    // alert time passed: it went off
  ok(sent.fired["l:a"] && !sent.planned["l:a"], "after its time the alert counts as sent");
  r = reconcile(wanted(JD, P, tj - 1800, { launches: [launch("a", tj + 900)], kp: kpQuiet }), sent, tj - 1700);
  ok(r.schedule.length === 0, "moved by 5 min after sending: not sent again");
  const tMoved = tj + 600 + LAUNCH_MOVED + 300;
  r = reconcile(wanted(JD, P, tj - 1800, { launches: [launch("a", tMoved)], kp: kpQuiet }), sent, tj - 1700);
  ok(r.schedule.length === 1 && /^Launch moved: now at/.test(r.schedule[0].title), `moved by 25 min: "${r.schedule[0]?.title}"`);
  r = reconcile(wanted(JD, P, tj - 1800, { launches: [launch("rll9", tj + 660, { source: "RocketLaunch.live" })], kp: kpQuiet }), sent, tj - 1700);
  ok(r.schedule.length === 0, "the same launch from RocketLaunch.live: not sent twice");
  r = reconcile(want1, null, t0);
  r = reconcile([], r.state, t0 + 900);
  ok(r.cancel.length === 1 && r.cancel[0].id === idOf("l:a"), "scrubbed (no longer wanted): cancelled");
  r = reconcile(want1, null, t0);
  r = reconcile([], r.state, t0 + 900, new Set(["aurora"]));
  ok(r.cancel.length === 0, "launch source down this run: left scheduled, not cancelled");
  r = reconcile(want1, null, tj - 600);
  ok(r.schedule.length === 1 && r.schedule[0].at === Math.round(tj - 600 + 5), "found late (10 min before T-0): goes off at once");
  r = reconcile(want1, null, tj - 60);
  ok(r.schedule.length === 0, "found a minute before T-0: too late, nothing");
}

// ---- aurora: two kinds (eye: overhead likely; cam: camera on the horizon). Digest: the forecast; Moment of: the live Kp
{
  const bLA = auroraBars(P.lat, P.lon);
  ok(bLA.eye === 9 && bLA.cam > 8 && bLA.cam <= 8.67, `LA bars: eye ${bLA.eye.toFixed(1)} (top of the scale), cam ${bLA.cam.toFixed(1)}`);
  const north = { lat: 46.8, lon: -92.1, zone: "America/Chicago" };              // Duluth
  const bD = auroraBars(north.lat, north.lon);
  ok(bD.cam < bD.horizon && bD.horizon < bD.eye && bD.eye < 9, `Duluth bars: cam ${bD.cam.toFixed(1)} < eye-on-horizon ${bD.horizon.toFixed(1)} < overhead ${bD.eye.toFixed(1)}`);
  const kpStorm = { kp: 9, rows: [[night.start - 3 * 3600, 5], [night.start, 8.7], [night.start + 3 * 3600, 9]] };
  const dig = wanted(only("dAuroraEye", "dAuroraCam"), P, t0, { kp: kpStorm });
  ok(dig.length === 1 && dig[0].kind === "digest" && dig[0].at === night.start - 3600, `Kp 9 forecast in LA: one digest, an hour before sunset: "${dig[0]?.title}"`);
  ok(/overhead likely/.test(dig[0]?.body) && /by camera/.test(dig[0]?.body) && /top of the scale/.test(dig[0]?.body), `... with both kinds: ${dig[0]?.body}`);
  const mo = wanted(only("mAuroraEye", "mAuroraCam"), P, t0, { kp: kpStorm });
  ok(mo.length === 2 && mo.every((x) => x.kind === "aurora-now" && x.at > night.start && x.at < night.start + 2 * 3600),
    `live Kp 9 at noon, Moment of on: set for when it's dark (${mo.map((x) => new Date(x.at * 1000).toISOString().slice(11, 16)).join(", ")} UTC)`);
  const dark = night.start + 5 * 3600;
  ok(!wanted(only("dAuroraEye", "dAuroraCam"), P, dark, { kp: kpStorm }).length, "past the digest's time, Moment of off: nothing");
  const both = only("dAuroraEye", "dAuroraCam", "mAuroraEye", "mAuroraCam");
  let r = reconcile(wanted(both, P, night.start - 7200, { kp: { ...kpStorm, kp: 3 } }), null, night.start - 7200);
  r = reconcile(wanted(both, P, dark, { kp: kpStorm }), r.state, dark);
  ok(r.state.fired[`dg:${Math.round(night.start)}`] && r.schedule.filter((x) => x.kind === "aurora-now").length === 2,
    "the digest told of it at dusk: Moment of still says when it's happening");
  // the user's own setup: digest both kinds, Moment of overhead only; quiet at dusk, a storm at 2 am
  const mine = only("dAuroraEye", "dAuroraCam", "mAuroraEye");
  const kpLate = { kp: 7, rows: [[night.start - 3 * 3600, 2], [night.start, 2], [night.start + 3 * 3600, 3]] };
  const kpLateD = { kp: 5, rows: kpLate.rows };
  const kpCalm = { kp: 1, rows: [[night.start - 3 * 3600, 1], [night.start, 1.3], [night.start + 3 * 3600, 1]] };
  r = reconcile(wanted(mine, north, night.start - 7200, { kp: kpCalm }), null, night.start - 7200);
  ok(r.schedule.length === 0, "quiet at dusk: no digest");
  r = reconcile(wanted(mine, north, dark, { kp: kpLateD }), r.state, dark);
  ok(r.schedule.length === 0, `Duluth, Kp ${kpLateD.kp} at night: past the camera bar, but its Moment of is off; under the overhead bar: nothing`);
  r = reconcile(wanted(mine, north, dark + 1800, { kp: kpLate }), r.state, dark + 1800);
  ok(r.schedule.length === 1 && /overhead likely/.test(r.schedule[0].title), `Kp 7 at night: wakes for overhead (${r.schedule[0]?.title})`);
  r = reconcile(wanted(mine, north, dark + 3600, { kp: kpLate }), r.state, dark + 3600);
  ok(r.schedule.length === 0, "and only once");
  ok(!wanted(both, P, t0, { kp: kpQuiet }).length, "quiet Kp: nothing");
  const kp5 = { kp: 3, rows: [[night.start - 3 * 3600, 3], [night.start, 5], [night.start + 3 * 3600, 4]] };
  const dD = wanted(only("dAuroraEye", "dAuroraCam"), north, t0, { kp: kp5 });
  ok(dD.length === 1 && /by camera/.test(dD[0].body) && !/overhead/.test(dD[0].body), `Kp 5 forecast in Duluth: digest says camera, not overhead (${dD[0]?.body})`);
}

// ---- aurora now: OVATION (a made-up map) and the solar wind, for Moment-of alerts in the dark
{
  const north = { lat: 46.8, lon: -92.1, zone: "America/Chicago" };              // Duluth
  const nN = SKY.night(north.lat, north.lon, t0, north.zone), dark = nN.start + 5 * 3600;
  const kpCalm = { kp: 1, rows: [[nN.start - 3 * 3600, 1], [nN.start, 1.3], [nN.start + 3 * 3600, 1]] };
  // an oval over Canada: `edge`% at its equatorward edge (52-53°N, ~580 km from Duluth), 40% from 54°N (out of sight), for 100°W-80°W (+ any extra cells)
  const oval = (edge, extra = []) => {
    const cells = [];
    for (let lo = 260; lo <= 280; lo++) for (let la = 52; la <= 60; la++) cells.push(lo * 181 + la + 90, la < 54 ? edge : 40);
    for (const [la, lo, a] of extra) cells.push(((lo + 360) % 360) * 181 + la + 90, a);
    return { cells };
  };
  const quietSw = { t: dark, arrive: dark + 3000, bz: 2, bt: 4, speed: 380, density: 3, bz30: 1, south_min: 0 };
  const strongSw = { ...quietSw, bz: -16, bz30: -14, speed: 620, south_min: 45 };
  const aurOf = (ov, sw = quietSw) => ({ ov: O.ovationAt(ov, north.lat, north.lon), sw });
  const at = O.ovationAt(oval(12), north.lat, north.lon);
  ok(at.cam === 12 && at.eye === 0 && at.over === 0 && at.at_lat >= 52 && at.at_km <= 800,
    `OVATION in sight from Duluth: ${at.cam}% at ${at.at_lat}°N ${at.at_km} km; none within ${O.AUR.eyeKm} km or overhead`);
  const at2 = O.ovationAt(oval(12), 34.1, -118.3);
  ok(at2.cam === 0, "the same oval is out of sight from Los Angeles");
  const near = { cells: [Math.round(268 * 181 + 47 + 90), 45] };
  ok(O.ovationAt(near, north.lat, north.lon).over === 45, "a 45% cell over Duluth counts as overhead");
  ok(O.swStrong(strongSw) && !O.swStrong(quietSw) && !O.swStrong(null), "solar wind: strongly favorable only with Bz well south and fast");

  const cam = only("mAuroraCam"), eye = only("mAuroraEye");
  let w = wanted(cam, north, dark, { kp: kpCalm, aur: aurOf(oval(12)) });
  ok(w.length === 1 && w[0].kind === "aurora-now" && /OVATION/.test(w[0].body) && /mi to the north/.test(w[0].body),
    `Kp 1, OVATION 12% in sight: camera alert (${w[0]?.title} | ${w[0]?.body})`);
  ok(!wanted(eye, north, dark, { kp: kpCalm, aur: aurOf(oval(12)) }).length, "... but not overhead");
  w = wanted(eye, north, dark, { kp: kpCalm, aur: aurOf(near) });
  ok(w.length === 1 && /overhead likely/.test(w[0].title) && /45% chance overhead/.test(w[0].body), `OVATION 45% overhead: ${w[0]?.title}`);
  ok(!wanted(cam, north, dark, { kp: kpCalm, aur: aurOf({ cells: [] }) }).length, "a quiet OVATION map and Kp 1: nothing");
  ok(!wanted(cam, north, nN.start - 7200, { kp: kpCalm, aur: aurOf(oval(12)) }).length,
    "OVATION before dusk says nothing about tonight: no alert");
  ok(wanted(cam, north, dark, { kp: kpCalm }).length === 0, "without OVATION, Kp 1: nothing (the Kp rule as before)");
  const bD = auroraBars(north.lat, north.lon);
  const kpNear = { kp: +(bD.eye - 0.7).toFixed(1), rows: kpCalm.rows };
  w = wanted(eye, north, dark, { kp: kpNear, aur: aurOf({ cells: [] }, strongSw) });
  ok(w.length === 1 && /may climb/.test(w[0].body) && /strongly favorable/.test(w[0].body),
    `Kp ${kpNear.kp}, under the overhead bar ${bD.eye.toFixed(1)}, with a strong solar wind: alert (${w[0]?.body})`);
  ok(!wanted(eye, north, dark, { kp: kpNear, aur: aurOf({ cells: [] }) }).length, "the same Kp with a quiet solar wind: nothing");
  let r = reconcile(wanted(cam, north, dark, { kp: kpCalm, aur: aurOf(oval(12)) }), null, dark);
  r = reconcile(wanted(cam, north, dark + 1800, { kp: kpCalm, aur: aurOf(oval(12)) }), r.state, dark + 1800);
  ok(r.schedule.length === 0, "OVATION alert: once a night");
}

// ---- settings from 1.0-1.3
{
  const m0 = migrate({ aurora: false, launch: true });
  ok(!m0.dAuroraEye && !m0.dAuroraCam && m0.mJellyDusk && !m0.mJellyDawn, "1.0 aurora off: both digest aurora kinds off");
  const m3 = migrate({ launch: true, launchDawn: true, iss: false, issDawn: true, auroraEyeNight: true, auroraCam: false, lead: 20 });
  ok(m3.mJellyDawn && !m3.mIssDusk && !m3.mIssDawn && m3.mAuroraEye && !m3.mAuroraCam && m3.dAuroraEye && !m3.dAuroraCam
    && m3.lead === 15 && m3.v === 2 && m3.launch === undefined, "1.3 settings: dawn and all-night options become Moment of ones");
  ok(migrate({ v: 2, lead: 20 }).lead === 15 && migrate({ v: 2, lead: 45 }).lead === 30 && migrate({ v: 2, lead: 1 }).lead === 1,
    "lead times from before 1.5 (20, 45) snap to the nearest choice");
  const m4 = migrate({ v: 2, mIssDawn: true, dIssDusk: false });
  ok(m4.mIssDawn && !m4.dIssDusk && m4.dJellyDusk, "1.4 settings kept as they are");
}

// ---- the evening digest
{
  const tj = tWithSunDown(8);
  const kpStorm = { kp: 4, rows: [[night.start, 9]] };
  const w = wanted(only("dJellyDusk", "dAuroraCam", "mJellyDusk"), P, t0, { launches: [launch("a", tj)], kp: kpStorm });
  const d = w.find((x) => x.kind === "digest");
  ok(d && d.title === "Tonight: launch, aurora" && /^\d\d:\d\d launch, Test a/.test(d.body) && /calendar/.test(d.body), `digest: "${d?.title}": ${d?.body}`);
  ok(w.some((x) => x.kind === "launch"), "and the launch's Moment of alert too");
  ok(!wanted(only("dJellyDawn"), P, t0, { launches: [launch("a", tj)], kp: kpQuiet }).length, "a dusk launch isn't in a dawn-only digest");
  let r = reconcile(wanted(only("dJellyDusk"), P, night.start + 3600, { launches: [launch("z", night.start + 2 * 3600 + 600)], kp: kpQuiet }), null, night.start + 3600);
  const lateOne = wanted(only("dLaunchOther"), P, night.start + 3600, { launches: [launch("z", night.start + 3 * 3600)], kp: kpQuiet });
  r = reconcile(lateOne, null, night.start + 3600);
  ok(r.schedule.length === 1 && r.schedule[0].kind === "digest" && r.schedule[0].at === Math.round(night.start + 3600 + 5), "found an hour after sunset: sent at once");
  ok(!wanted(only("dLaunchOther"), P, night.start + 3 * 3600, { launches: [launch("z", night.start + 4 * 3600)], kp: kpQuiet }).length,
    "found 3 h after sunset: too late for a digest");
  r = reconcile(lateOne, null, night.start + 3600);
  r = reconcile([], r.state, night.start + 3700, new Set(["launch", "iss", "train", "aurora-now"]));
  ok(r.cancel.length === 0, "a set digest stays when this run couldn't check it");
}

// ---- dawn: launches, ISS and trains in the morning are their own items
{
  const morning = night.end - 3600;                    // an hour before sunrise
  let tm = morning - 3 * 3600;
  while (-A.bodyAltAz("sun", tm + 300, VAN.lat, VAN.lon).alt > 8) tm += 60;  // Sun 8° down at the pad, rising
  const data = { launches: [launch("m", tm)], kp: kpQuiet };
  const at = tm - 4 * 3600;
  ok(!wanted(only("mJellyDusk"), P, at, data).some((x) => x.kind === "launch"), "dawn jellyfish launch: not a dusk one");
  ok(wanted(only("mJellyDawn"), P, at, data).some((x) => x.kind === "launch"), "dawn jellyfish launch: with Moment of, dawn");
  const d = wanted(only("dJellyDawn"), P, t0, data).find((x) => x.kind === "digest");
  ok(d && /launch, Test m/.test(d.body), `... and in that evening's digest: ${d?.body}`);
}

// ---- ISS: a recent element set, from a week before its epoch to ten days after (passes come in seasons)
{
  const iss = JSON.parse(fs.readFileSync(new URL("./fixtures/iss.json", import.meta.url)));
  const ep = Date.parse(iss.EPOCH + "Z") / 1000;
  let found = 0, any = 0, dawnOnly = 0;
  for (let d = -7; d < 10; d++) {
    const now = ep + d * 86400;
    const all = wanted(only("mIssDusk", "mIssDawn", { issMinEl: 10, issMaxMag: 5 }), P, now, { iss });
    const good = wanted(only("mIssDusk", "mIssDawn"), P, now, { iss });
    const eve = wanted(only("mIssDusk"), P, now, { iss });
    for (const g of eve) ok(!good.every((x) => x.key !== g.key) && A.bodyAltAz("sun", g.t + 600, P.lat, P.lon).alt < A.bodyAltAz("sun", g.t - 600, P.lat, P.lon).alt, `evening pass kept without dawn: ${g.title}`);
    dawnOnly += good.length - eve.length;
    any += all.length; found += good.length;
    for (const g of good) ok(/^ISS at \d\d:\d\d: \d+° high, magnitude -/.test(g.title) && g.at === g.t - 1800, `ISS: ${g.title} | ${g.body}`);
  }
  ok(any > 0 && found > 0, `visible ISS passes in 17 days: ${any}, of which high and bright: ${found} (${dawnOnly} at dawn, dropped without dawn)`);
}

console.log(`\n${n - fails} of ${n} passed`);
process.exit(fails ? 1 : 0);
