// Builds www/ (what Capacitor packs into the APK) from the web page's own files, unchanged:
//   ../site/*            the page (minus the service worker and its file list: the app has every file already,
//                        and minus the merit lab, as make_zip.py leaves it out)
//   sky-darkness tiles   from ../site/dark/<source>/, else the folder given by --dark <dir> or TONIGHTS_SKY_DARK
//                        (e.g. the unpacked deploy copy's site/dark); only sources the manifest marks open
//   web/*                the app-only additions (the Notifications panel), linked into index.html here
//   runner/runner.js     bundled with esbuild into www/runner.js for the background runner
//
//   node tools/build_www.mjs [--dark <folder holding the tiles, e.g. a deployed copy's site/dark>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const SITE = path.resolve(APP, "..", "site");
const WWW = path.join(APP, "www");
const SKIP = new Set(["sw.js", "precache.json", "merit-lab.html", "meritlab.js", "meritscen.js"]);

const argDark = (() => { const i = process.argv.indexOf("--dark"); return i > 0 ? process.argv[i + 1] : process.env.TONIGHTS_SKY_DARK; })();

function copyTree(src, dst, filter = () => true) {
  let n = 0;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (!filter(s, e)) continue;
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); n += copyTree(s, d, filter); }
    else { fs.copyFileSync(s, d); n++; }
  }
  return n;
}

fs.rmSync(WWW, { recursive: true, force: true });
fs.mkdirSync(WWW, { recursive: true });

// 1. the page
const darkDir = path.join(SITE, "dark");
let n = copyTree(SITE, WWW, (s, e) => {
  if (SKIP.has(e.name) || /private/i.test(e.name) || /\.(zip|7z|rar|apk)$/i.test(e.name)) return false;
  if (e.isDirectory() && s === path.join(SITE, "download")) return false;   // the site's APK download, not the app
  return !(e.isDirectory() && path.dirname(s) === darkDir);             // tiles: below, open sources only
});

// 2. sky-darkness tiles (not in git)
const man = JSON.parse(fs.readFileSync(path.join(darkDir, "manifest.json"), "utf8"));
const closed = man.sources.filter((s) => !s.open).map((s) => s.id);
if (closed.length) throw new Error(`dark/manifest.json lists sources not marked open: ${closed} (make_zip.py refuses them too)`);
for (const src of man.sources) {
  const cands = [path.join(darkDir, src.id), argDark && path.join(argDark, src.id)].filter(Boolean);
  const from = cands.find((d) => fs.existsSync(d) && fs.readdirSync(d).length);
  if (!from) { console.warn(`WARNING: no tiles for ${src.id} (looked in ${cands.join(", ")}): the darkness map won't work offline`); continue; }
  fs.mkdirSync(path.join(WWW, "dark", src.id), { recursive: true });
  const k = copyTree(from, path.join(WWW, "dark", src.id), (s, e) => e.isDirectory() || /\.png$/i.test(e.name));
  console.log(`dark/${src.id}: ${k} tiles from ${from}`);
  n += k;
}

// 3. the app-only additions, linked into the page (window.Capacitor checks keep them inert anywhere else)
fs.mkdirSync(path.join(WWW, "app"), { recursive: true });
n += copyTree(path.join(APP, "web"), path.join(WWW, "app"));
const idx = path.join(WWW, "index.html");
let html = fs.readFileSync(idx, "utf8");
if (!html.includes("</head>") || !html.includes("</body>")) throw new Error("index.html: no </head> or </body>");
html = html.replace("</head>", '<link rel="stylesheet" href="app/notify.css">\n<script src="app/geo.js"></script>\n</head>')
  .replace("</body>", '<script type="module" src="app/notify.js"></script>\n</body>');
fs.writeFileSync(idx, html);

// 4. the background runner
await esbuild.build({ entryPoints: [path.join(APP, "runner", "runner.js")], bundle: true, format: "iife", target: "es2019",
  outfile: path.join(WWW, "runner.js"), legalComments: "none", logLevel: "warning" });
const kb = (fs.statSync(path.join(WWW, "runner.js")).size / 1024).toFixed(0);
console.log(`www/: ${n} files from site/ and web/, runner.js ${kb} KB`);
