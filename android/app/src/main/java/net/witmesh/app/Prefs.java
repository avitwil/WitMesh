package net.witmesh.app;

import android.content.Context;
import android.content.SharedPreferences;

/** What the user switched on in this app (the phone tools). Kept by Android in the app's private storage. */
final class Prefs {
    private Prefs() {}

    private static SharedPreferences tools(Context c) {
        return c.getApplicationContext().getSharedPreferences("tools", Context.MODE_PRIVATE);
    }

    static boolean toolOn(Context c, String tool) {
        return tools(c).getBoolean("on_" + tool, false);
    }

    static void setTool(Context c, String tool, boolean on) {
        tools(c).edit().putBoolean("on_" + tool, on).commit();
    }

    /** One-time codes in messages are hidden from the agent unless the user chose otherwise. */
    static boolean hideCodes(Context c) {
        return tools(c).getBoolean("hide_codes", true);
    }

    static void setHideCodes(Context c, boolean hide) {
        tools(c).edit().putBoolean("hide_codes", hide).commit();
    }
}
