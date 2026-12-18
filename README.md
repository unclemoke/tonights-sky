# Tonight's Sky

A nightly cheat-sheet for casual stargazers and astrophotographers: is tonight worth going out, and what's up there?
Live at **https://astro.unclemoke.com**.

- **Sunset to sunrise at a glance:** the Sun, Moon, planets and the Milky Way core on one chart, with twilight, moonlight
  and darkness.
- **The forecast that matters at night:** cloud, dew point, wind, smoke and dust, from the US National Weather Service
  (or Open-Meteo elsewhere), with "Photography" and "Events/Sights" prospects for the night.
- **Things worth stepping outside for:** rocket launches from nearby sites (with twilight "jellyfish" odds), bright ISS
  passes, Starlink trains, eclipses, meteor showers, comets, and the aurora chance from NOAA's Kp for your latitude.
- **How dark it is where you are**, from the 2016 World Atlas of Artificial Night Sky Brightness.
- **Works offline** as an installable web app, and there's a sideloadable **Android app** with on-phone notifications
  for rare sights (`android-app/`).

Everything is worked out in the browser (or on the phone). There's no server-side state, no account, no cookies and no
analytics; data comes straight from each source's free public API. The visitor's position goes only to the weather
service, rounded to about 1 km.

## Layout

| Path | What |
|---|---|
| `site/` | The web page. Static files, no build step: `index.html`, `about.html` (sources, credits, privacy), `js/`, `css/`, `img/`, `data/comets.json`, `dark/manifest.json`, the service worker `sw.js` |
| `worker/index.js`, `wrangler.jsonc` | Optional Cloudflare Worker: serves `site/` and adds `api/where` (a rough location guess from Cloudflare's own request data), `api/comets` (relays JPL's comet query, which browsers can't call) and `api/ics` (calendar files for events) |
| `tools/` | `build_dark_tiles.py` (the sky-darkness tiles), `build_comets.py` (the comet snapshot), `make_precache.py` (the offline app's file list), `make_icons.py`, `make_zip.py` (a ready-to-upload zip) |
| `android-app/` | The Android app (Capacitor): the same page plus background checks and local notifications. See its README. |

## Running it

Locally (location services need `localhost` or https):

```
python -m http.server 8095
```

then open http://localhost:8095/site/.

**Any static host** (GitHub Pages, Netlify, plain web space): upload `site/`. Without the Worker the page starts at a
default place until the visitor allows location or picks one, comets come from `data/comets.json` (refresh it with
`tools/build_comets.py` now and then), and "Add to calendar" links need the Worker.

**Cloudflare Workers** (everything works): with Node.js, `npx wrangler login` and `npx wrangler deploy` from this
folder. Rename the Worker in `wrangler.jsonc` if you like.

## The sky-darkness tiles

`site/dark/` holds only the manifest in git. The tiles (about 900 PNGs, 9 MB) are built from the atlas, a 3 GB download:

1. Download `World_Atlas_2015.zip` from https://datapub.gfz.de/download/10.5880.GFZ.1.4.2016.001/ and unzip
   `World_Atlas_2015.tif` into `data/raw/falchi2016/`.
2. For the water mask, Natural Earth II (`NE2_HR_LC_SR_W_DR.tif`, naturalearthdata.com) into
   `data/raw/natural-earth/NE2_HR_LC_SR_W_DR/`.
3. `python tools/build_dark_tiles.py` (needs numpy, rasterio, Pillow; about a minute).

**The atlas is CC BY-NC 4.0** (Falchi et al. 2016, doi 10.5880/GFZ.1.4.2016.001 and 10.1126/sciadv.1600377), so the
tiles built from it are non-commercial only, whatever this project's own license says. Without tiles the page works,
and the darkness map just stays empty.

## Data sources

Weather: NWS (public domain) and Open-Meteo (CC BY 4.0). Aerosols: Open-Meteo / Copernicus CAMS. Kp: NOAA SWPC.
Launches: Launch Library 2 by The Space Devs (free tier, 15 requests per hour per address). ISS and Starlink orbits:
CelesTrak. Comets: JPL Small-Body Database. Place search: Open-Meteo geocoding (GeoNames). Map picker: Leaflet and
OpenStreetMap. Moon picture: NASA SVS CGI Moon Kit (public domain). The full credits, with links, are in
`site/about.html`; keep them if you run your own copy.

## License

The code is MIT licensed (see `LICENSE`). Data from the sources above, and the sky-darkness tiles, stay under their own
terms.
