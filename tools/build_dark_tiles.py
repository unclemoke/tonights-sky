"""Build the sky-darkness tiles for the web page: light-pollution zones per 1/120 deg pixel, in 5 x 5 deg tiles.

Sources (pick with --source; each goes in its own folder under site/dark/, listed in site/dark/manifest.json, so the
page can offer either or both):

  falchi2016  Falchi et al. 2016, The New World Atlas of Artificial Night Sky Brightness (GFZ Data Services,
              doi 10.5880/GFZ.1.4.2016.001; paper doi 10.1126/sciadv.1600377). CC BY-NC 4.0 since 13 Nov 2019
              (the landing page; the zip's 2016 README predates that). Artificial zenith brightness in mcd/m2, from
              2014 VIIRS data, world 85N-60S. Download World_Atlas_2015.zip (653 MB) from
              https://datapub.gfz.de/download/10.5880.GFZ.1.4.2016.001/ and unzip World_Atlas_2015.tif into
              data/raw/falchi2016/.
  lorenz2025  D. Lorenz's Light Pollution Atlas 2025 (djlorenz.github.io/astronomy/lp/), North America. NO licence
              stated: personal use only. Do not publish this one unless the author has said yes.
              data/raw/lpatlas/NorthAmerica2025.png.

Both are put on the same zone scale: Lorenz's zones 0, 1a ... 7b, each whole zone 3x the artificial brightness of
the last, by the Light Pollution Index LPI = artificial / natural brightness (natural = 22.0 mag/arcsec2 =
0.171 mcd/m2). Falchi's values are binned into those zones; Lorenz's PNG already is them. Water (sea, big lakes) from
Natural Earth II (public domain), data/raw/natural-earth/NE2_HR_LC_SR_W_DR/NE2_HR_LC_SR_W_DR.tif.

Tile format: 600 x 600 8-bit greyscale PNG, row 0 at the tile's north edge; pixel = zone * 16 (0 .. 224), 240 = water.
File name {south}_{west}.png (e.g. 30_-120.png covers 30-35 N, 120-115 W). In the manifest, a tile that is all
zone 0 land is "0" (no file), a tile that is all water is left out.

    python tools/build_dark_tiles.py --source falchi2016

The data/raw/ paths above are under this project (or the repository holding it); or set TONIGHTS_SKY_RAW to the data/raw folder.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import time

import numpy as np
import rasterio
from PIL import Image
from rasterio.windows import Window

HERE = pathlib.Path(__file__).resolve().parent
SITE = HERE.parent / "site"
_raws = [HERE.parents[2] / "data" / "raw", HERE.parents[1] / "data" / "raw"]
RAW = pathlib.Path(os.environ["TONIGHTS_SKY_RAW"]) if os.environ.get("TONIGHTS_SKY_RAW") else next((r for r in _raws if r.exists()), _raws[-1])
NE2 = RAW / "natural-earth" / "NE2_HR_LC_SR_W_DR" / "NE2_HR_LC_SR_W_DR.tif"
PPD = 120                    # pixels per degree
TILE = 5                     # degrees
WATER = 15
NATURAL_MCD = 0.171168       # 22.0 mag/arcsec2 in mcd/m2

# name, RGB (Lorenz's key), mag/arcsec2 (bright end, dark end), LPI (low, high)
ZONES = [
    ("0",  (0, 0, 0),         21.99, 22.00, 0.00, 0.01),
    ("1a", (34, 34, 34),      21.93, 21.99, 0.01, 0.06),
    ("1b", (66, 66, 66),      21.89, 21.93, 0.06, 0.11),
    ("2a", (20, 47, 114),     21.81, 21.89, 0.11, 0.19),
    ("2b", (33, 84, 216),     21.69, 21.81, 0.19, 0.33),
    ("3a", (15, 87, 20),      21.51, 21.69, 0.33, 0.58),
    ("3b", (31, 161, 42),     21.25, 21.51, 0.58, 1.00),
    ("4a", (110, 100, 30),    20.91, 21.25, 1.00, 1.73),
    ("4b", (184, 166, 37),    20.49, 20.91, 1.73, 3.00),
    ("5a", (191, 100, 30),    20.02, 20.49, 3.00, 5.20),
    ("5b", (253, 150, 80),    19.50, 20.02, 5.20, 9.00),
    ("6a", (251, 90, 73),     18.95, 19.50, 9.00, 15.59),
    ("6b", (251, 153, 138),   18.38, 18.95, 15.59, 27.00),
    ("7a", (160, 160, 160),   17.80, 18.38, 27.00, 46.77),
    ("7b", (242, 242, 242),   None,  17.80, 46.77, None),
]
WATER_RGB = (10, 22, 40)

SOURCES = {
    "falchi2016": {
        "name": "World Atlas of Artificial Night Sky Brightness (Falchi et al. 2016)",
        "short": "World Atlas 2016, Falchi et al.",
        "credit": "Falchi, F.; Cinzano, P.; Duriscoe, D.; Kyba, C. C. M.; Elvidge, C. D.; Baugh, K.; Portnov, B.; "
                  "Rybnikova, N. A.; Furgoni, R. (2016): Supplement to: The New World Atlas of Artificial Night Sky "
                  "Brightness. GFZ Data Services, doi:10.5880/GFZ.1.4.2016.001; and Science Advances 2(6), e1600377, "
                  "doi:10.1126/sciadv.1600377. Binned into zones and combined with Natural Earth II water for this page.",
        "licence": "CC BY-NC 4.0", "url": "https://doi.org/10.5880/GFZ.1.4.2016.001", "data": "VIIRS 2014",
        "open": True, "box": (-180, -60, 180, 85),
    },
    "lorenz2025": {
        "name": "Light Pollution Atlas 2025 (D. Lorenz)",
        "short": "Light Pollution Atlas 2025, D. Lorenz",
        "credit": "Light Pollution Atlas 2025, D. Lorenz (djlorenz.github.io/astronomy/lp/), from the 2025 VIIRS night "
                  "lights. Used with permission.",
        "licence": "none stated: publish only with the author's permission", "url": "https://djlorenz.github.io/astronomy/lp/",
        "data": "VIIRS 2025", "open": False, "box": (-180, 10, -55, 75),
    },
}


def water_mask(west: int, south: int) -> np.ndarray:
    """True where Natural Earth II's colour is its water blue, 600 x 600 for the tile (1/60 deg doubled)."""
    with rasterio.open(NE2) as d:
        win = Window((west + 180) * 60, (90 - south - TILE) * 60, TILE * 60, TILE * 60)
        r, g, b = (x.astype(np.int16) for x in d.read(window=win, boundless=True, fill_value=0))
    w = (b >= 150) & (b - r >= 50) & (b >= g)
    return w.repeat(2, 0).repeat(2, 1)


def lpi_to_zone(lpi: np.ndarray) -> np.ndarray:
    edges = np.array([z[4] for z in ZONES[1:]], np.float64)          # lower LPI bound of zones 1a .. 7b
    return np.searchsorted(edges, lpi, side="right").astype(np.uint8)


class Falchi:
    def __init__(self):
        self.d = rasterio.open(RAW / "falchi2016" / "World_Atlas_2015.tif")
        self.top, self.left = self.d.bounds.top, self.d.bounds.left
        self.res = self.d.res[0]

    def band(self, south: int) -> np.ndarray:
        """Zones for the 5-degree band [south, south + 5] x all longitudes, at exactly 1/120 deg (nearest pixel)."""
        north = south + TILE
        lat = north - (np.arange(TILE * PPD) + 0.5) / PPD
        rows = np.floor((self.top - lat) / self.res).astype(np.int64)
        lon = -180 + (np.arange(360 * PPD) + 0.5) / PPD
        cols = np.clip(np.floor((lon - self.left) / self.res).astype(np.int64), 0, self.d.width - 1)
        r0, r1 = max(0, rows.min()), min(self.d.height, rows.max() + 1)
        out = np.zeros((TILE * PPD, 360 * PPD), np.uint8)
        if r0 >= r1:
            return out
        data = self.d.read(1, window=Window(0, r0, self.d.width, r1 - r0))
        data = np.where(np.isfinite(data) & (data >= 0), data, 0)
        ok = (rows >= r0) & (rows < r1)
        out[ok] = lpi_to_zone(data[rows[ok] - r0][:, cols] / NATURAL_MCD)
        return out


class Lorenz:
    ATLAS_W, ATLAS_N = -180, 75

    def __init__(self):
        Image.MAX_IMAGE_PIXELS = None
        im = Image.open(RAW / "lpatlas" / "NorthAmerica2025.png")
        pal = np.array(im.getpalette()[:768], np.int32).reshape(-1, 3)
        lut = np.full(256, 255, np.uint8)
        for k, z in enumerate(ZONES):
            hit = np.where((pal == z[1]).all(1))[0]
            assert len(hit) == 1, (z, hit)
            lut[hit[0]] = k
        self.z = lut[np.asarray(im)]

    def band(self, south: int) -> np.ndarray:
        out = np.zeros((TILE * PPD, 360 * PPD), np.uint8)
        r0 = (self.ATLAS_N - south - TILE) * PPD
        if r0 < 0 or r0 >= self.z.shape[0]:
            return out
        part = self.z[r0:r0 + TILE * PPD]
        out[:part.shape[0], :part.shape[1]] = np.where(part == 255, 0, part)
        return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", choices=sorted(SOURCES), default="falchi2016")
    a = ap.parse_args()
    src = SOURCES[a.source]
    reader = Falchi() if a.source == "falchi2016" else Lorenz()
    out_dir = SITE / "dark" / a.source
    out_dir.mkdir(parents=True, exist_ok=True)
    for f in out_dir.glob("*.png"):
        f.unlink()
    w0, s0, e0, n0 = src["box"]
    tiles, nbytes, t0 = {}, 0, time.time()
    for south in range(s0, n0, TILE):
        band = reader.band(south)
        for west in range(w0, e0, TILE):
            c = (west + 180) * PPD
            z = band[:, c:c + TILE * PPD].copy()
            water = water_mask(west, south)
            if water.all():
                continue
            z[water] = WATER
            key = f"{south}_{west}"
            if not (z[~water] != 0).any():
                tiles[key] = "0"
                continue
            p = out_dir / f"{key}.png"
            Image.fromarray(z * 16, "L").save(p, optimize=True)
            nbytes += p.stat().st_size
            tiles[key] = "f"
        print(f"{south:+d}: {sum(v == 'f' for v in tiles.values())} files, {nbytes / 1e6:.1f} MB, {time.time() - t0:.0f} s",
              flush=True)

    man_path = SITE / "dark" / "manifest.json"
    try:
        man = json.loads(man_path.read_text())
    except (OSError, ValueError):
        man = {"sources": []}
    man["zones"] = [{"name": n, "rgb": rgb, "mag": [m0, m1], "lpi": [l0, l1]} for n, rgb, m0, m1, l0, l1 in ZONES]
    man["water_rgb"] = WATER_RGB
    man["sources"] = [s for s in man.get("sources", []) if s["id"] != a.source]
    man["sources"].append({"id": a.source, **{k: v for k, v in src.items() if k != "box"}, "box": list(src["box"]),
                           "ppd": PPD, "tile_deg": TILE, "built": time.strftime("%Y-%m-%d"), "tiles": tiles})
    man["sources"].sort(key=lambda s: s["id"])
    man_path.write_text(json.dumps(man, separators=(",", ":")))
    print(f"done: {len(tiles)} tiles ({sum(v == 'f' for v in tiles.values())} files, {nbytes / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
