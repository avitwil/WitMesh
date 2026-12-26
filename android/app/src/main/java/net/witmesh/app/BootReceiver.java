package net.witmesh.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The agent comes back after the phone restarts or the app is updated (its scheduled tasks, its other devices). */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        try {
            c.startForegroundService(new Intent(c, CoreService.class));
        } catch (Throwable ignored) { // Android may refuse a start from the background; opening the app starts it
        }
    }
}
