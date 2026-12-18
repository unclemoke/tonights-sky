"""Snapshot of comets that could get bright, for sites without the Cloudflare Worker (JPL's API doesn't allow
browser requests, so a static page can't ask it directly). The query: perihelion within 150 days,
q < 2.5 AU, absolute magnitude M1 < 14. Re-run before uploading; the page says how old the snapshot is.

    python export/astro-web/tools/build_comets.py      -> site/data/comets.json
"""
import json
import pathlib
import time
import urllib.parse
import urllib.request

OUT = pathlib.Path(__file__).resolve().parents[1] / "site" / "data" / "comets.json"


def main() -> None:
    jd = time.time() / 86400 + 2440587.5
    cdata = json.dumps({"AND": ["q|LT|2.5", "M1|LT|14", f"tp|RG|{jd - 150:.1f}|{jd + 150:.1f}"]})
    q = urllib.parse.urlencode({"fields": "full_name,e,q,tp,om,w,i,M1,K1", "sb-kind": "c", "sb-cdata": cdata})
    req = urllib.request.Request(f"https://ssd-api.jpl.nasa.gov/sbdb_query.api?{q}", headers={"User-Agent": "astro-web-build/1"})
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.loads(r.read().decode("utf-8"))
    out = []
    for row in d.get("data", []):
        try:
            name, e, qq, tp, om, w, inc, m1, k1 = row
            out.append({"name": name.strip(), "e": float(e), "q": float(qq), "tp": float(tp), "om": float(om),
                        "w": float(w), "i": float(inc), "M1": float(m1), "K1": float(k1 or 10)})
        except (TypeError, ValueError):
            continue
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"asof": time.strftime("%Y-%m-%d"), "source": "JPL Small-Body Database (ssd-api.jpl.nasa.gov)",
                               "comets": out}, indent=0))
    print(f"{len(out)} comets -> {OUT}")


if __name__ == "__main__":
    main()
