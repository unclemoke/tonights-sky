"""site/precache.json: what the offline app (site/sw.js) keeps a copy of when installed: the whole public site.
make_zip.py runs this first, so the list always matches what ships. The sky-darkness tiles aren't listed (they're not in
git): sw.js adds them from dark/manifest.json. The Android app's APK (download/, if it's there) isn't either.

    python export/astro-web/tools/make_precache.py
"""
import json
import pathlib

SITE = pathlib.Path(__file__).resolve().parents[1] / "site"
LAB_ONLY = {"merit-lab.html", "meritlab.js", "meritscen.js"}
SKIP = LAB_ONLY | {"sw.js", "precache.json"}


def main() -> list:
    def keep(p: pathlib.Path) -> bool:
        rel = p.relative_to(SITE).as_posix()
        if rel.startswith("dark/") and rel != "dark/manifest.json":
            return False
        return (p.is_file() and p.name not in SKIP and p.suffix.lower() not in (".zip", ".7z", ".rar", ".apk")
                and "private" not in p.name.lower())

    files = sorted(p.relative_to(SITE).as_posix() for p in SITE.rglob("*") if keep(p))
    files = ["./"] + [f for f in files if f != "index.html"] + ["index.html"]
    (SITE / "precache.json").write_text(json.dumps(files, indent=0) + "\n", encoding="utf-8")
    print(f"precache.json: {len(files)} files")
    return files


if __name__ == "__main__":
    main()
