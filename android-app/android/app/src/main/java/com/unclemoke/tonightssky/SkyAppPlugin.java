package com.unclemoke.tonightssky;

import android.Manifest;
import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.usage.UsageStatsManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

/**
 * What the Notifications panel (web/notify.js) needs from Android: the state of every setting the alerts depend on,
 * the permission prompts, shortcuts to the right settings screens, and the moon-phase icon switch.
 */
@CapacitorPlugin(
    name = "SkyApp",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "background", strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION })
    }
)
public class SkyAppPlugin extends Plugin {
    static final String DURASPEED = "com.mediatek.duraspeed";

    private boolean granted(String perm) {
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean installed(String pkg) {
        try {
            getContext().getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        int sdk = Build.VERSION.SDK_INT;
        r.put("sdk", sdk);
        r.put("release", Build.VERSION.RELEASE);
        r.put("maker", Build.MANUFACTURER);
        r.put("model", Build.MODEL);
        try {
            PackageInfo me = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            r.put("versionCode", sdk >= 28 ? me.getLongVersionCode() : me.versionCode);
            r.put("versionName", me.versionName);
        } catch (PackageManager.NameNotFoundException ignored) { }
        r.put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled());
        AlarmManager am = c.getSystemService(AlarmManager.class);
        r.put("exactAlarms", sdk < 31 || am.canScheduleExactAlarms());
        PowerManager pm = c.getSystemService(PowerManager.class);
        r.put("batteryUnrestricted", pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        r.put("location", granted(Manifest.permission.ACCESS_COARSE_LOCATION));
        r.put("preciseLocation", granted(Manifest.permission.ACCESS_FINE_LOCATION));
        r.put("backgroundLocation", sdk < 29 ? granted(Manifest.permission.ACCESS_COARSE_LOCATION) : granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION));
        r.put("locationOn", LocationManagerCompat.isLocationEnabled(c.getSystemService(LocationManager.class)));
        if (sdk >= 28) {
            ActivityManager act = c.getSystemService(ActivityManager.class);
            r.put("backgroundRestricted", act.isBackgroundRestricted());
            UsageStatsManager us = c.getSystemService(UsageStatsManager.class);
            int b = us.getAppStandbyBucket();
            r.put("standbyBucket", b <= 10 ? "active" : b <= 20 ? "working set" : b <= 30 ? "frequent" : b <= 40 ? "rare" : b <= 45 ? "restricted" : "never");
        }
        r.put("duraSpeed", installed(DURASPEED));
        r.put("moonIcon", MoonIcon.isOn(c));
        r.put("moonStep", MoonIcon.step(System.currentTimeMillis()));
        r.put("iconShowing", MoonIcon.current(c));
        call.resolve(r);
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == com.getcapacitor.PermissionState.GRANTED) {
            status(call);
            return;
        }
        requestPermissionForAlias("notifications", call, "afterPermission");
    }

    @PluginMethod
    public void requestLocation(PluginCall call) {
        requestPermissionForAlias("location", call, "afterPermission");
    }

    /** Android 10 asks in a dialog; 11 and later send you to the app's location page ("Allow all the time"). */
    @PluginMethod
    public void requestBackgroundLocation(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29) { status(call); return; }
        if (!granted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            call.reject("Allow location for the app first");
            return;
        }
        requestPermissionForAlias("background", call, "afterPermission");
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        status(call);
    }

    private void open(PluginCall call, Intent... intents) {
        for (Intent i : intents) {
            try {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
                return;
            } catch (ActivityNotFoundException | SecurityException ignored) {
                // try the next one
            }
        }
        call.reject("no settings screen for that on this phone");
    }

    private Intent appDetails() {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) { open(call, appDetails()); }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        open(call, new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName()),
            appDetails());
    }

    /** The system's "Allow / Don't allow" battery question (sideloaded apps may ask; Play would frown on it). */
    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        open(call, new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName())),
            new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), appDetails());
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < 31) { call.resolve(); return; }
        open(call, new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getContext().getPackageName())), appDetails());
    }

    /** A web address in the phone's browser (the APK download, the calendar file): the app's WebView only shows the page. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://")) { call.reject("https only"); return; }
        open(call, new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        open(call, new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS), appDetails());
    }

    private static int screenScore(String name) {
        String n = name.toLowerCase();
        return (n.contains("main") ? 4 : 0) + (n.contains("setting") ? 2 : 0) + (n.contains("booster") || n.contains("duraspeed") ? 1 : 0)
            + (n.endsWith("activity") ? 1 : 0);
    }

    /**
     * MediaTek's DuraSpeed (on Ulefone and others) stops background apps that aren't on its list. It has no launcher
     * icon on some phones: then try its own screens (the likeliest first), and failing that the main Settings list,
     * where it has an entry. Resolves {opened: "duraspeed" | "settings"}.
     */
    @PluginMethod
    public void openDuraSpeed(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        List<Intent> tries = new ArrayList<>();
        Intent launch = pm.getLaunchIntentForPackage(DURASPEED);
        if (launch != null) tries.add(launch);
        try {
            PackageInfo pi = pm.getPackageInfo(DURASPEED, PackageManager.GET_ACTIVITIES);
            if (pi.activities != null) {
                List<ActivityInfo> acts = new ArrayList<>();
                for (ActivityInfo a : pi.activities) if (a.exported && a.enabled) acts.add(a);
                acts.sort((a, b) -> screenScore(b.name) - screenScore(a.name));
                for (ActivityInfo a : acts) tries.add(new Intent().setClassName(DURASPEED, a.name));
            }
        } catch (PackageManager.NameNotFoundException ignored) { }
        for (Intent i : tries) {
            try {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                JSObject r = new JSObject();
                r.put("opened", "duraspeed");
                r.put("screen", i.getComponent() != null ? i.getComponent().getClassName() : "launcher");
                call.resolve(r);
                return;
            } catch (ActivityNotFoundException | SecurityException ignored) {
                // try the next one
            }
        }
        try {
            getContext().startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            JSObject r = new JSObject();
            r.put("opened", "settings");
            call.resolve(r);
        } catch (ActivityNotFoundException e) {
            call.reject("no settings screen for that on this phone");
        }
    }

    private static JSObject fix(Location l) {
        JSObject r = new JSObject();
        r.put("lat", l.getLatitude());
        r.put("lon", l.getLongitude());
        r.put("acc", l.hasAccuracy() ? l.getAccuracy() : null);
        r.put("time", l.getTime());
        r.put("provider", l.getProvider());
        return r;
    }

    /**
     * The page's "Use my location", done natively: the WebView's own low-accuracy request only asks the network
     * provider, which many phones (and Android without Google's location service) never answer. Takes the newest
     * position any provider already has if it is recent enough (maxAge ms), else listens to every enabled provider
     * (GPS too, if precise location is allowed) and answers with the first fix, or the newest old one at the timeout.
     */
    @PluginMethod
    public void locate(PluginCall call) {
        boolean fine = granted(Manifest.permission.ACCESS_FINE_LOCATION);
        if (!fine && !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            call.reject("no location permission", "permission");
            return;
        }
        long maxAge = call.getLong("maxAge", 600000L);
        long timeout = call.getLong("timeout", 45000L);
        LocationManager lm = getContext().getSystemService(LocationManager.class);
        Location best = null;
        List<String> providers = new ArrayList<>();
        for (String p : lm.getProviders(true)) {
            try {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            } catch (SecurityException | IllegalArgumentException ignored) { }
            if (!LocationManager.PASSIVE_PROVIDER.equals(p) && (fine || !LocationManager.GPS_PROVIDER.equals(p))) providers.add(p);
        }
        if (best != null && System.currentTimeMillis() - best.getTime() <= maxAge) { call.resolve(fix(best)); return; }
        final Location old = best;
        if (providers.isEmpty()) {
            if (old != null) call.resolve(fix(old));
            else call.reject("location is switched off on this phone", "off");
            return;
        }
        final Handler h = new Handler(Looper.getMainLooper());
        final boolean[] done = { false };
        final LocationListener ll = new LocationListener() {
            @Override public void onLocationChanged(Location l) {
                if (done[0]) return;
                done[0] = true;
                lm.removeUpdates(this);
                call.resolve(fix(l));
            }
            @Override public void onStatusChanged(String p, int status, Bundle extras) { }
            @Override public void onProviderEnabled(String p) { }
            @Override public void onProviderDisabled(String p) { }
        };
        try {
            for (String p : providers) lm.requestLocationUpdates(p, 0L, 0f, ll, Looper.getMainLooper());
        } catch (SecurityException | IllegalArgumentException e) {
            lm.removeUpdates(ll);
            call.reject(e.getMessage(), "error");
            return;
        }
        h.postDelayed(() -> {
            if (done[0]) return;
            done[0] = true;
            lm.removeUpdates(ll);
            if (old != null) call.resolve(fix(old));
            else call.reject("no position from this phone in time (indoors, GPS can take minutes)", "timeout");
        }, timeout);
    }

    @PluginMethod
    public void setMoonIcon(PluginCall call) {
        MoonIcon.setOn(getContext(), Boolean.TRUE.equals(call.getBoolean("on", true)));
        status(call);                      // the icon itself changes when the app goes to the background
    }
}
