package net.witmesh.app;

import android.content.ComponentName;
import android.content.Context;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The ADB and root editions: the door between the agent's requests and the two parts taken from WitBox's phone app,
 * ControlService (acting on the screen through Android's accessibility service) and DeviceTools (the phone's own data).
 */
final class Control {
    private Control() {}

    private static String service(Context c) {
        return new ComponentName(c, ControlService.class).flattenToString();
    }

    static boolean enabled(Context c) {
        return ControlService.get() != null;
    }

    /** A rooted phone: switch the screen service on without sending the user to Android's settings. */
    static boolean enableWithRoot(Context c) {
        try {
            String cur = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            String me = service(c), all = cur == null || cur.isEmpty() ? me : cur.contains(me) ? cur : cur + ":" + me;
            Process p = new ProcessBuilder("su", "-c", "settings put secure enabled_accessibility_services '" + all.replace("'", "") + "' && settings put secure accessibility_enabled 1").redirectErrorStream(true).start();
            if (!p.waitFor(20, java.util.concurrent.TimeUnit.SECONDS)) { p.destroy(); return false; }
            if (p.exitValue() != 0) return false;
            for (int i = 0; i < 20 && ControlService.get() == null; i++) Thread.sleep(150);
            return ControlService.get() != null;
        } catch (Throwable t) {
            return false;
        }
    }

    static JSONObject state(Context c) {
        return DeviceTools.state(c);
    }

    static void setTool(Context c, String name, boolean on) throws Exception {
        if ("hide_codes".equals(name)) { Prefs.setHideCodes(c, on); return; }
        if (!DeviceTools.isTool(name)) throw new Bridge.Fail("unknown phone tool: " + name);
        Prefs.setTool(c, name, on);
    }

    static String[] permsFor(String tool) {
        if (DeviceTools.LOCATION.equals(tool) && android.os.Build.VERSION.SDK_INT >= 29
                && c0(android.Manifest.permission.ACCESS_FINE_LOCATION)) return new String[]{android.Manifest.permission.ACCESS_BACKGROUND_LOCATION};
        return DeviceTools.permsFor(tool);
    }

    private static boolean c0(String perm) {
        MainActivity a = MainActivity.instance;
        return a != null && a.checkSelfPermission(perm) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    static JSONObject screen(Context c, JSONObject a) throws Exception {
        ControlService s = ControlService.get();
        if (s == null) throw new Bridge.Fail("the screen service is switched off: the user switches it on in WitMesh's settings on the phone (Android's accessibility settings)");
        String action = a.optString("action");
        JSONObject q = new JSONObject();
        switch (action) {
            case "read_screen":
                return shown(s.perform(q.put("type", "read_screen")));
            case "tap_text":
                s.perform(q.put("type", "click_text").put("text", a.optString("text")).put("index", a.optInt("index", 0)));
                break;
            case "tap":
                s.perform(q.put("type", "tap").put("x", a.getDouble("x")).put("y", a.getDouble("y")));
                break;
            case "type":
                s.perform(q.put("type", "type").put("text", a.optString("text")));
                break;
            case "swipe":
                s.perform(q.put("type", "swipe").put("x1", a.getDouble("x")).put("y1", a.getDouble("y")).put("x2", a.getDouble("x2")).put("y2", a.getDouble("y2")));
                break;
            case "scroll": {
                String d = a.optString("direction", "down");
                JSONObject size = s.perform(new JSONObject().put("type", "read_screen"));
                double w = size.optDouble("width", 1080), h = size.optDouble("height", 2000);
                s.perform(q.put("type", "scroll").put("x", w / 2).put("y", h / 2).put("dx", d.equals("left") ? -3 : d.equals("right") ? 3 : 0).put("dy", d.equals("up") ? -3 : d.equals("down") ? 3 : 0));
                break;
            }
            case "key": {
                String k = a.optString("key").toLowerCase();
                if (k.equals("back") || k.equals("home") || k.equals("recents") || k.equals("notifications")) s.perform(q.put("type", "global").put("name", k));
                else s.perform(q.put("type", "key").put("keys", k));
                break;
            }
            case "open_app":
                s.perform(q.put("type", "open_app").put("package", a.optString("text")));
                break;
            default:
                throw new Bridge.Fail("unknown screen action: " + action);
        }
        Thread.sleep(500);
        return shown(s.perform(new JSONObject().put("type", "read_screen")));
    }

    /** What the screen service read, as text for the agent. */
    private static JSONObject shown(JSONObject r) throws Exception {
        String app = r.optString("app", "");
        return new JSONObject().put("text", (app.isEmpty() ? "" : "App: " + app + "\n") + "Screen " + r.optInt("width") + "x" + r.optInt("height")
                + (r.optBoolean("truncated") ? " (long screen: only its beginning is shown)" : "") + "\n" + r.optString("screen"));
    }

    static JSONObject phone(Context c, JSONObject a) throws Exception {
        JSONObject q = new JSONObject(a.toString());
        q.put("type", a.optString("action"));
        if (a.has("to") && !q.has("number")) q.put("number", a.optString("to"));
        try {
            return new JSONObject().put("result", DeviceTools.perform(c, q));
        } catch (Exception e) {
            String m = String.valueOf(e.getMessage());
            throw new Bridge.Fail(m.startsWith("tool_off") || m.contains("permission") ? m + " — the user switches it on in WitMesh's settings on the phone" : m);
        }
    }
}
