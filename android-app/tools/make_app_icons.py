"""The app's icons, in the style of the web app's (tools/make_icons.py: the page's Moon photo, the dark side
earthshine-dim, on black), into android/app/src/main/res:

    drawable-nodpi/ic_moon_00..29.png   adaptive-icon foregrounds: the Moon at 30 steps of its 29.5-day cycle
                                        (00 new, 15 full; lit on the right while waxing, as seen from the north)
    mipmap-anydpi-v26/ic_moon_NN.xml    adaptive icons for the launcher aliases (MoonIcon.java picks one a day)
    mipmap-anydpi-v26/ic_launcher*.xml  the fixed icon (a waxing crescent, like the web app's), when moon phases are off
    drawable-nodpi/splash.png           the launch screen: the same crescent, small, on black

    python export/astro-web/android-app/tools/make_app_icons.py
"""
import math
import pathlib

import numpy as np
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
MOON = HERE.parents[1] / "site" / "img" / "moon.png"
RES = HERE.parent / "android" / "app" / "src" / "main" / "res"
N = 30
FIXED = 4                       # the fixed icon: a waxing crescent, about 4 days old
SIZE = 324                      # 108 dp at xxhdpi (xxxhdpi screens scale it up a little; keeps the APK small)
FILL = 0.60                     # the disk's share of the canvas: inside the 66 dp safe zone every mask keeps


def phase_image(k: int, size: int = SIZE, fill: float = FILL) -> Image.Image:
    S = size * 2
    D = int(S * fill)
    photo = np.asarray(Image.open(MOON).convert("RGB").resize((D, D), Image.LANCZOS)).astype(np.float32)
    y, x = np.mgrid[0:D, 0:D].astype(np.float32)
    x = (x + 0.5) / D * 2 - 1
    y = (y + 0.5) / D * 2 - 1
    r2 = x * x + y * y
    w = np.sqrt(np.clip(1 - y * y, 0, 1))               # the disk's half-width on this row
    th = 2 * math.pi * k / N                              # 0 new, pi full
    if th <= math.pi:
        lit = x > w * math.cos(th)                        # waxing: lit from the right
    else:
        lit = x < -w * math.cos(th)                       # waning: lit on the left
    shade = np.where(lit, 1.0, 0.16)[..., None]
    face = photo * shade
    alpha = np.clip((1 - np.sqrt(r2)) * D / 2 + 0.5, 0, 1) * 255   # anti-aliased rim
    rgba = np.dstack([face, alpha]).astype(np.uint8)
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    im.paste(Image.fromarray(rgba, "RGBA"), ((S - D) // 2, (S - D) // 2))
    return im.resize((size, size), Image.LANCZOS)


ADAPTIVE = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/icon_background"/>
    <foreground android:drawable="@drawable/{fg}"/>
</adaptive-icon>
"""


def main() -> None:
    nodpi = RES / "drawable-nodpi"
    anydpi = RES / "mipmap-anydpi-v26"
    nodpi.mkdir(parents=True, exist_ok=True)
    anydpi.mkdir(parents=True, exist_ok=True)
    for k in range(N):
        phase_image(k).save(nodpi / f"ic_moon_{k:02d}.png", optimize=True)
        (anydpi / f"ic_moon_{k:02d}.xml").write_text(ADAPTIVE.format(fg=f"ic_moon_{k:02d}"), encoding="utf-8")
    for name in ("ic_launcher", "ic_launcher_round"):
        (anydpi / f"{name}.xml").write_text(ADAPTIVE.format(fg=f"ic_moon_{FIXED:02d}"), encoding="utf-8")
    splash = Image.new("RGB", (480, 480), (0, 0, 0))
    m = phase_image(FIXED, 480, 0.42)
    splash.paste(m, (0, 0), m)
    splash.save(nodpi / "splash.png", optimize=True)
    total = sum(p.stat().st_size for p in nodpi.glob("ic_moon_*.png"))
    print(f"{N} phases, {total / 1024:.0f} KB, in {nodpi}")


if __name__ == "__main__":
    main()
