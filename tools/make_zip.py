"""Pack the ready-to-upload zip: site/ (the web page), worker/ + wrangler.jsonc (Cloudflare), README.md.

    python export/astro-web/tools/make_zip.py      -> export/astro-web/tonights-sky.zip

Refuses to pack a sky-darkness source that isn't marked open (the Lorenz atlas, until its author says yes), and any
file whose name says private.
"""
import json
import pathlib
import zipfile

import make_precache

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "tonights-sky.zip"
LAB_ONLY = {"merit-lab.html", "meritlab.js", "meritscen.js"}


def main() -> None:
    make_precache.main()                         # the offline app's file list, to match what ships
    man = json.loads((ROOT / "site" / "dark" / "manifest.json").read_text())
    closed = [s["id"] for s in man["sources"] if not s.get("open")]
    if closed:
        raise SystemExit(f"manifest lists non-open sources {closed}: remove them (or mark open once permitted) first")
    # stray archives (e.g. a hand-made zip of the site saved inside it) never go in
    files = [p for p in (ROOT / "site").rglob("*") if p.is_file() and p.suffix.lower() not in (".zip", ".7z", ".rar")]
    # the night merit lab is a local debug page: it stays out of the public site (merit.js itself ships; the page uses it)
    files = [p for p in files if p.name not in LAB_ONLY]
    files += [ROOT / "worker" / "index.js", ROOT / "wrangler.jsonc", ROOT / "README.md"]
    bad = [p for p in files if "private" in p.name.lower()]
    if bad:
        raise SystemExit(f"refusing private files: {bad}")
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        for p in files:
            z.write(p, "tonights-sky/" + p.relative_to(ROOT).as_posix())
    print(f"{len(files)} files -> {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
