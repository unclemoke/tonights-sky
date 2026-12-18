package com.unclemoke.tonightssky;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;

/** Runs before anything else in the app's process, the background job's included. */
public class SkyApplication extends Application {
    /** The channel the alerts use (runner.js asks for it by name): high importance, so they pop up. */
    public static final String CHANNEL = "sights";

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Rare sights", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Launches, bright ISS passes, Starlink trains and aurora, shortly before they happen");
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        getSystemService(NotificationManager.class).createNotificationChannel(ch);
        MoonIcon.schedule(this);
    }
}
