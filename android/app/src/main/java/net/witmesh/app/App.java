package net.witmesh.app;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.StrictMode;

public class App extends Application {
    static final String CH_CORE = "core", CH_MSG = "msg";

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel core = new NotificationChannel(CH_CORE, getString(R.string.ch_core), NotificationManager.IMPORTANCE_MIN);
        core.setShowBadge(false);
        nm.createNotificationChannel(core);
        nm.createNotificationChannel(new NotificationChannel(CH_MSG, getString(R.string.ch_msg), NotificationManager.IMPORTANCE_DEFAULT));
        // the agent opens a file the user asked for in the app that handles it (a file:// address inside an intent)
        StrictMode.setVmPolicy(new StrictMode.VmPolicy.Builder().build());
    }
}
