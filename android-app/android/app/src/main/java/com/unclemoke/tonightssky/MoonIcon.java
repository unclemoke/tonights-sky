package com.unclemoke.tonightssky;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * The home-screen icon follows the Moon: 30 launcher aliases (AndroidManifest.xml, ".Moon00" new to ".Moon29"), one
 * enabled at a time, plus ".Launcher" with the fixed crescent when the phases are turned off. Android has no other
 * way to change an app's icon. Swapped when the app goes to the background (MainActivity.onStop) and every few hours
 * by {@link Job}; only when the step has changed, so about once a day.
 *
 * The phase is the mean one (from a known new Moon and the mean synodic month): within about a day of the true
 * phase, which is all 30 icons can show anyway.
 */
public final class MoonIcon {
    static final String PREFS = "skyapp";
    static final String KEY_ON = "moonIcon";
    static final int STEPS = 30;
    private static final double SYNODIC_DAYS = 29.530588853;
    private static final long NEW_MOON_MS = 947182440000L;          // 2000-01-06 18:14 UTC
    private static final String TAG = "MoonIcon";

    private MoonIcon() {}

    /** 0 = new, 15 = full, at time ms. */
    public static int step(long ms) {
        double age = ((ms - NEW_MOON_MS) / 86400000.0) % SYNODIC_DAYS;
        if (age < 0) age += SYNODIC_DAYS;
        return (int) Math.round(age / SYNODIC_DAYS * STEPS) % STEPS;
    }

    public static boolean isOn(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ON, true);
    }

    public static void setOn(Context c, boolean on) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ON, on).apply();
    }

    /** The alias's class name: under the code's package, which the debug build's package id (".debug") doesn't change. */
    private static ComponentName alias(Context c, int k) {
        String cls = MoonIcon.class.getPackage().getName() + (k < 0 ? ".Launcher" : String.format(Locale.US, ".Moon%02d", k));
        return new ComponentName(c.getPackageName(), cls);
    }

    /** The alias that's showing now (-1: the fixed icon). */
    public static int current(Context c) {
        PackageManager pm = c.getPackageManager();
        for (int k = -1; k < STEPS; k++) {
            int s = pm.getComponentEnabledSetting(alias(c, k));
            if (s == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return k;
        }
        return -1;                                               // nothing set yet: the manifest's default, the fixed icon
    }

    /** Show the icon for today (or the fixed one); a no-op when it's showing already. */
    public static synchronized void apply(Context c) {
        try {
            int want = isOn(c) ? step(System.currentTimeMillis()) : -1;
            if (current(c) == want) return;
            PackageManager pm = c.getPackageManager();
            // the new one first, so there's always a launcher entry
            pm.setComponentEnabledSetting(alias(c, want),
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            for (int k = -1; k < STEPS; k++) {
                if (k == want) continue;
                ComponentName cn = alias(c, k);
                int s = pm.getComponentEnabledSetting(cn);
                boolean on = s == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                    || (k == -1 && s == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT);
                if (on) pm.setComponentEnabledSetting(cn, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
            Log.i(TAG, "icon now " + alias(c, want).getShortClassName());
        } catch (Exception ex) {
            Log.w(TAG, "icon swap failed", ex);
        }
    }

    /** Every 6 hours (WorkManager keeps it across reboots). */
    public static void schedule(Context c) {
        PeriodicWorkRequest w = new PeriodicWorkRequest.Builder(Job.class, 6, TimeUnit.HOURS).build();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork("moon-icon", ExistingPeriodicWorkPolicy.KEEP, w);
    }

    public static class Job extends Worker {
        public Job(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

        @NonNull
        @Override
        public Result doWork() {
            apply(getApplicationContext());
            return Result.success();
        }
    }
}
