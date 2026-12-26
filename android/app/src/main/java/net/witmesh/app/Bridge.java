package net.witmesh.app;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.biometrics.BiometricManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.os.UserManager;
import android.provider.Settings;
import android.util.Log;
import android.webkit.MimeTypeMap;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * What the agent cannot do from its own process and the app does for it: one small HTTP door on loopback, open only to
 * whoever holds the secret of this run (the agent's process, which the app started). One request is one action; see
 * core/android.mjs for the other side.
 */
final class Bridge {
    private static final String TAG = "WitMeshBridge";
    private final Context app;
    private final String token = CoreService.newToken();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final AtomicInteger notes = new AtomicInteger(100);
    private ServerSocket server;

    Bridge(Context c) {
        app = c.getApplicationContext();
    }

    int port() {
        return server.getLocalPort();
    }

    String token() {
        return token;
    }

    void start() throws Exception {
        server = new ServerSocket(0, 20, InetAddress.getByAddress(new byte[]{127, 0, 0, 1}));
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    final Socket s = server.accept();
                    pool.execute(() -> serve(s));
                } catch (Throwable e) {
                    if (!server.isClosed()) Log.w(TAG, "accept: " + e);
                }
            }
        }, "witmesh-bridge");
        t.setDaemon(true);
        t.start();
    }

    void stop() {
        try { server.close(); } catch (Throwable ignored) { }
        pool.shutdownNow();
    }

    private void serve(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(15_000);
            InputStream in = sock.getInputStream();
            ByteArrayOutputStream head = new ByteArrayOutputStream();
            int state = 0;
            for (int b; state < 4 && (b = in.read()) >= 0 && head.size() < 16384; ) {
                head.write(b);
                state = (b == '\r' && (state == 0 || state == 2)) || (b == '\n' && (state == 1 || state == 3)) ? state + 1 : b == '\r' ? 1 : 0;
            }
            String[] lines = head.toString("ISO-8859-1").split("\r\n");
            int len = 0;
            String given = "";
            for (String l : lines) {
                int i = l.indexOf(':');
                if (i < 0) continue;
                String k = l.substring(0, i).trim().toLowerCase(Locale.ROOT), v = l.substring(i + 1).trim();
                if (k.equals("content-length")) len = Integer.parseInt(v);
                if (k.equals("x-wm-bridge")) given = v;
            }
            JSONObject out;
            int status = 200;
            if (!lines[0].startsWith("POST /call ") || len < 0 || len > 4_000_000) {
                status = 404;
                out = new JSONObject().put("ok", false).put("error", "not found");
            } else if (!MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), token.getBytes(StandardCharsets.UTF_8))) {
                status = 403;
                out = new JSONObject().put("ok", false).put("error", "forbidden");
            } else {
                byte[] body = new byte[len];
                for (int got = 0, n; got < len && (n = in.read(body, got, len - got)) > 0; ) got += n;
                sock.setSoTimeout(0);
                try {
                    JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
                    JSONObject args = req.optJSONObject("args");
                    out = act(req.optString("action"), args == null ? new JSONObject() : args);
                    if (!out.has("ok")) out.put("ok", true);
                } catch (Fail f) {
                    out = new JSONObject().put("ok", false).put("error", f.getMessage()).put("code", f.code);
                } catch (Throwable t) {
                    Log.w(TAG, "action failed", t);
                    out = new JSONObject().put("ok", false).put("error", String.valueOf(t.getMessage() == null ? t : t.getMessage()));
                }
            }
            byte[] data = out.toString().getBytes(StandardCharsets.UTF_8);
            OutputStream o = sock.getOutputStream();
            o.write(("HTTP/1.1 " + status + " OK\r\ncontent-type: application/json\r\ncontent-length: " + data.length + "\r\nconnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
            o.write(data);
            o.flush();
        } catch (Throwable t) {
            Log.w(TAG, "request: " + t);
        }
    }

    /** A refusal the agent's side shows in words; code "none" = this phone cannot do it at all. */
    static final class Fail extends Exception {
        final String code;

        Fail(String message) {
            this(message, "");
        }

        Fail(String message, String code) {
            super(message);
            this.code = code;
        }
    }

    private JSONObject act(String action, JSONObject a) throws Exception {
        switch (action) {
            case "info":
                return info();
            case "state":
                return state();
            case "grant":
                return grant(a.optString("what"));
            case "tool":
                Control.setTool(app, a.optString("name"), a.optBoolean("on"));
                return state();
            case "auth":
                return AuthActivity.ask(app, a.optString("reason"));
            case "open":
                return open(a.optString("target"));
            case "apps":
                return apps(a.optString("query").toLowerCase(Locale.ROOT));
            case "notify":
                return notifyUser(a.optString("title", "WitMesh"), a.optString("text"));
            case "web":
                return WebTool.perform(app, a);
            case "screen":
                return Control.screen(app, a);
            case "phone":
                return Control.phone(app, a);
            case "stt":
                return new JSONObject().put("text", Speech.transcribe(app, new File(a.getString("file")), a.optString("lang", "he")));
            case "tts":
                Speech.say(app, a.getString("text"), a.optDouble("rate", 1), a.optString("lang", "he"), new File(a.getString("file")));
                return new JSONObject();
            default:
                throw new Fail("unknown action: " + action);
        }
    }

    private JSONObject info() throws Exception {
        JSONObject o = new JSONObject().put("model", (Build.MANUFACTURER + " " + Build.MODEL).trim()).put("release", Build.VERSION.RELEASE)
                .put("sdk", Build.VERSION.SDK_INT).put("edition", BuildConfig.EDITION).put("appVersion", BuildConfig.VERSION_NAME);
        JSONArray signs = new JSONArray();
        try {
            DevicePolicyManager dpm = app.getSystemService(DevicePolicyManager.class);
            List<ComponentName> admins = dpm == null ? null : dpm.getActiveAdmins();
            if (admins != null) for (ComponentName cn : admins) {
                if (dpm.isDeviceOwnerApp(cn.getPackageName())) signs.put("device owner: " + cn.getPackageName());
                else if (dpm.isProfileOwnerApp(cn.getPackageName())) signs.put("work profile: " + cn.getPackageName());
            }
            UserManager um = app.getSystemService(UserManager.class);
            if (Build.VERSION.SDK_INT >= 30 && um != null && um.isManagedProfile() && signs.length() == 0) signs.put("work profile");
        } catch (Throwable ignored) {
        }
        o.put("managed", signs.length() > 0).put("signs", signs);
        KeyguardManager kg = app.getSystemService(KeyguardManager.class);
        boolean secure = kg != null && kg.isDeviceSecure(), bio = false;
        if (Build.VERSION.SDK_INT >= 29) {
            BiometricManager bm = app.getSystemService(BiometricManager.class);
            bio = bm != null && bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
        } else bio = secure && app.getPackageManager().hasSystemFeature(PackageManager.FEATURE_FINGERPRINT);
        o.put("credential", secure).put("biometric", bio);
        o.put("speech", Speech.canListen(app)).put("tts", Speech.canSpeak(app));
        return o;
    }

    private JSONObject state() throws Exception {
        PowerManager pm = app.getSystemService(PowerManager.class);
        NotificationManager nm = app.getSystemService(NotificationManager.class);
        return new JSONObject().put("edition", BuildConfig.EDITION).put("control", BuildConfig.CONTROL)
                .put("accessibility", Control.enabled(app)).put("allFiles", allFiles())
                .put("notifications", nm != null && nm.areNotificationsEnabled())
                .put("mic", app.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                .put("battery", pm != null && pm.isIgnoringBatteryOptimizations(app.getPackageName()))
                .put("overlay", Settings.canDrawOverlays(app)).put("foreground", MainActivity.resumed)
                .put("tools", Control.state(app)).put("hideCodes", Prefs.hideCodes(app));
    }

    private boolean allFiles() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return app.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    /** Take the user to the place where Android lets them switch something on; the user decides there. */
    private JSONObject grant(String what) throws Exception {
        final MainActivity act = MainActivity.instance;
        if (act == null || !MainActivity.resumed) throw new Fail("open WitMesh on the phone first");
        Uri pkg = Uri.parse("package:" + app.getPackageName());
        Intent i = null;
        String[] perms = null;
        switch (what) {
            case "allFiles":
                if (Build.VERSION.SDK_INT >= 30) i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, pkg);
                else perms = new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE, android.Manifest.permission.READ_EXTERNAL_STORAGE};
                break;
            case "notifications":
                if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                        && act.shouldShowRequestPermissionRationale(android.Manifest.permission.POST_NOTIFICATIONS) == false && !Prefs.toolOn(app, "asked_notifications")) {
                    Prefs.setTool(app, "asked_notifications", true);
                    perms = new String[]{android.Manifest.permission.POST_NOTIFICATIONS};
                } else i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, app.getPackageName());
                break;
            case "mic":
                perms = new String[]{android.Manifest.permission.RECORD_AUDIO};
                break;
            case "battery":
                i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg);
                break;
            case "overlay":
                i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg);
                break;
            case "accessibility":
                if (!BuildConfig.CONTROL) throw new Fail("this edition of WitMesh cannot act on the screen of other apps", "none");
                if (BuildConfig.EDITION.equals("root") && Control.enableWithRoot(app)) return state();
                i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                break;
            case "listener":
                if (!BuildConfig.CONTROL) throw new Fail("this edition of WitMesh cannot read other apps' notifications", "none");
                i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
                break;
            case "app":
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg);
                break;
            default:
                if (what.startsWith("tool:")) perms = Control.permsFor(what.substring(5));
                if (perms == null || perms.length == 0) throw new Fail("nothing to grant for " + what);
        }
        final Intent go = i;
        final String[] ask = perms;
        act.runOnUiThread(() -> {
            try {
                if (go != null) act.startActivity(go);
                else act.requestPermissions(ask, 7);
            } catch (Throwable t) {
                try { act.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + app.getPackageName()))); } catch (Throwable ignored) { }
            }
        });
        return new JSONObject().put("opened", true);
    }

    /** Android lets an app bring another app up only while it is on screen itself, or after the user allowed more. */
    private void mayStart() throws Fail {
        if (MainActivity.resumed || Settings.canDrawOverlays(app) || Control.enabled(app)) return;
        throw new Fail("Android lets WitMesh open an app only while WitMesh itself is on the screen. To let it do so at any time (a scheduled task), the user switches on \"display over other apps\" for WitMesh in WitMesh's settings.");
    }

    private JSONObject open(String target) throws Exception {
        if (target.isEmpty()) throw new Fail("nothing to open");
        PackageManager pmgr = app.getPackageManager();
        Intent i;
        String what;
        if (target.matches("^[a-zA-Z][a-zA-Z0-9+.-]*:.*") && !target.startsWith("/")) {
            i = new Intent(Intent.ACTION_VIEW, Uri.parse(target));
            what = target;
        } else if (target.startsWith("/")) {
            File f = new File(target);
            if (!f.exists()) throw new Fail("no such file: " + target);
            if (f.isDirectory()) throw new Fail("a folder cannot be opened this way on Android; list it with file_list");
            String ext = MimeTypeMap.getFileExtensionFromUrl(Uri.fromFile(f).toString());
            String mime = ext == null ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase(Locale.ROOT));
            i = new Intent(Intent.ACTION_VIEW).setDataAndType(Uri.fromFile(f), mime == null ? "*/*" : mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            what = f.getName();
        } else {
            i = pmgr.getLaunchIntentForPackage(target);
            what = target;
            if (i == null) {
                String q = target.toLowerCase(Locale.ROOT), best = null, bestLabel = null;
                for (ResolveInfo r : launchers()) {
                    String label = String.valueOf(r.loadLabel(pmgr)), l = label.toLowerCase(Locale.ROOT);
                    if (l.equals(q)) { best = r.activityInfo.packageName; bestLabel = label; break; }
                    if (best == null && l.contains(q)) { best = r.activityInfo.packageName; bestLabel = label; }
                }
                if (best != null) { i = pmgr.getLaunchIntentForPackage(best); what = bestLabel + " (" + best + ")"; }
            }
            if (i == null) throw new Fail("there is no app called \"" + target + "\" on this phone; see apps_list");
        }
        mayStart();
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            MainActivity act = MainActivity.instance;
            if (act != null && MainActivity.resumed) act.startActivity(i);
            else app.startActivity(i);
        } catch (Throwable t) {
            throw new Fail("nothing on this phone can open " + what);
        }
        return new JSONObject().put("opened", what);
    }

    private List<ResolveInfo> launchers() {
        return app.getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0);
    }

    private JSONObject apps(String q) throws Exception {
        PackageManager pmgr = app.getPackageManager();
        JSONArray out = new JSONArray();
        java.util.TreeMap<String, String> sorted = new java.util.TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (ResolveInfo r : launchers()) {
            String label = String.valueOf(r.loadLabel(pmgr)), p = r.activityInfo.packageName;
            if (q.isEmpty() || label.toLowerCase(Locale.ROOT).contains(q) || p.toLowerCase(Locale.ROOT).contains(q)) sorted.put(label + "\u0000" + p, p);
        }
        for (java.util.Map.Entry<String, String> e : sorted.entrySet()) {
            if (out.length() >= 300) break;
            out.put(new JSONObject().put("label", e.getKey().substring(0, e.getKey().indexOf('\u0000'))).put("package", e.getValue()));
        }
        return new JSONObject().put("apps", out);
    }

    private JSONObject notifyUser(String title, String text) throws Exception {
        NotificationManager nm = app.getSystemService(NotificationManager.class);
        if (nm == null || !nm.areNotificationsEnabled()) throw new Fail("notifications are switched off for WitMesh on this phone");
        Intent open = new Intent(app, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Notification n = new Notification.Builder(app, App.CH_MSG).setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(app, 0, open, PendingIntent.FLAG_IMMUTABLE)).build();
        nm.notify(notes.incrementAndGet(), n);
        return new JSONObject();
    }
}
