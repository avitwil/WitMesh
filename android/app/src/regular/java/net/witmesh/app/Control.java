package net.witmesh.app;

import android.content.Context;

import org.json.JSONObject;

/** The regular edition has no part that acts on other apps' screens or reads the phone's own data. */
final class Control {
    private Control() {}

    static boolean enabled(Context c) { return false; }

    static boolean enableWithRoot(Context c) { return false; }

    static JSONObject state(Context c) { return new JSONObject(); }

    static void setTool(Context c, String name, boolean on) throws Exception { throw new Bridge.Fail("this edition of WitMesh has no phone tools", "none"); }

    static String[] permsFor(String tool) { return new String[0]; }

    static JSONObject screen(Context c, JSONObject a) throws Exception { throw new Bridge.Fail("this edition of WitMesh cannot act on the screen of other apps", "none"); }

    static JSONObject phone(Context c, JSONObject a) throws Exception { throw new Bridge.Fail("this edition of WitMesh cannot read the phone's own data", "none"); }
}
