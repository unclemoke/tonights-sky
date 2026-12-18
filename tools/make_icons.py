"""Home-screen icons for the offline app (site/img/icon-*.png): the page's Moon photo as a crescent, on black.

    python export/astro-web/tools/make_icons.py
"""
import pathlib

from PIL import Image, ImageDraw

IMG = pathlib.Path(__file__).resolve().parents[1] / "site" / "img"


def moon(size: int, fill: float) -> Image.Image:
    """img/moon.png lit as a waxing crescent (the dark side earthshine-dim), its disk `fill` of the icon's width
    (smaller for maskable icons, which phones crop to a circle or squircle)."""
    S = size * 4
    D = int(S * fill)
    photo = Image.open(IMG / "moon.png").convert("RGB").resize((D, D), Image.LANCZOS)
    disk = Image.new("L", (D, D), 0)
    ImageDraw.Draw(disk).ellipse([0, 0, D - 1, D - 1], fill=255)
    shade = Image.new("L", (D, D), 255)                  # 255 lit, low = dark side
    sd = ImageDraw.Draw(shade)
    sd.pieslice([0, 0, D - 1, D - 1], 90, 270, fill=30)
    sd.ellipse([D * 0.5 - D * 0.27, 0, D * 0.5 + D * 0.27, D - 1], fill=30)
    lit = Image.composite(photo, Image.new("RGB", (D, D), 0), shade.point(lambda v: 255 if v > 128 else 0))
    dim = photo.point(lambda v: int(v * 0.16))
    face = Image.composite(lit, dim, shade.point(lambda v: 255 if v > 128 else 0))
    im = Image.new("RGB", (S, S), (0, 0, 0))
    im.paste(face, ((S - D) // 2, (S - D) // 2), disk)
    return im.resize((size, size), Image.LANCZOS)


def main() -> None:
    for size, fill, name in ((192, 0.86, "icon-192.png"), (512, 0.86, "icon-512.png"),
                             (512, 0.62, "icon-maskable-512.png"), (180, 0.78, "apple-touch-icon.png")):
        moon(size, fill).save(IMG / name, optimize=True)
        print(IMG / name)


if __name__ == "__main__":
    main()
