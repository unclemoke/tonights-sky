// App only (a classic script in <head>, so it is in place before the page's own code asks for a position).
// In the Android app, the page's "Use my location" goes to the app's native locate (SkyAppPlugin.java): the WebView's
// own low-accuracy request only asks the phone's network location, which often never answers. Without permission yet,
// the WebView's request runs as before (with GPS allowed), so Android shows its usual location question.
(function () {
  "use strict";
  var C = window.Capacitor, g = navigator.geolocation;
  if (!C || !C.isNativePlatform || !C.isNativePlatform() || !g) return;
  var orig = g.getCurrentPosition.bind(g);
  var LONG = 45000;                                       // a cold GPS start indoors can take this long
  function err(code, message) {
    return { code: code, message: message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
  }
  g.getCurrentPosition = function (ok, bad, o) {
    o = o || {};
    var timeout = Math.max(o.timeout || 0, LONG);
    C.nativePromise("SkyApp", "locate", { maxAge: o.maximumAge || 0, timeout: timeout }).then(function (r) {
      ok({ coords: { latitude: r.lat, longitude: r.lon, accuracy: r.acc == null ? 1000 : r.acc, altitude: null,
        altitudeAccuracy: null, heading: null, speed: null }, timestamp: r.time });
    }, function (e) {
      if (e && e.code === "permission") {
        orig(ok, bad, { enableHighAccuracy: true, timeout: timeout, maximumAge: o.maximumAge || 0 });
      } else if (bad) {
        bad(err(e && e.code === "timeout" ? 3 : 2, (e && e.message) || String(e)));
      }
    });
  };
})();
