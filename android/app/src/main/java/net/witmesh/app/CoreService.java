package net.witmesh.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * The agent itself: the same core as on Windows and Linux (Node, in its own process), kept running by this service so
 * scheduled tasks and the user's other devices reach it while the app is not on screen. The service unpacks the core
 * that travels inside the app, starts the bridge (what only an app can do on Android), starts the core and brings it
 * back when it stops.
 */
public class CoreService extends Service {
    private static final String TAG = "WitMeshCore";
    static volatile String url = "";      // the address of the agent's interface on loopback, with its one-time token
    static volatile String error = "";    // why the agent is not up, in words for the screen
    static volatile CoreService instance;

    private volatile Process node;
    private volatile boolean stopping;
    private Bridge bridge;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Notification n = new Notification.Builder(this, App.CH_CORE).setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(getString(R.string.app_name)).setContentText(getString(R.string.running)).setOngoing(true)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE)).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
        new Thread(this::run, "witmesh-core").start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopping = true;
        Process p = node;
        if (p != null) p.destroy();
        if (bridge != null) bridge.stop();
        if (instance == this) instance = null;
        url = "";
        super.onDestroy();
    }

    /** Start the agent again (the "try again" button, or after the user changed something it reads at start). */
    static void restart() {
        CoreService s = instance;
        Process p = s == null ? null : s.node;
        if (p != null) p.destroy();
    }

    private void run() {
        File root = new File(getFilesDir(), "core"), data = new File(getFilesDir(), "data"), log = new File(getFilesDir(), "core.log");
        try {
            unpack(root);
            bridge = new Bridge(this);
            bridge.start();
            NetworkReporter.start(this);
        } catch (Throwable t) {
            Log.e(TAG, "setup", t);
            error = String.valueOf(t.getMessage());
            return;
        }
        String lib = getApplicationInfo().nativeLibraryDir;
        File exe = new File(lib, "libwitmeshnode.so"), urlFile = new File(data, "ui.url");
        int quick = 0;
        while (!stopping) {
            long began = System.currentTimeMillis();
            try {
                if (!exe.exists()) throw new Exception("the agent's runtime is missing from this build (" + exe.getName() + ")");
                data.mkdirs();
                urlFile.delete();
                List<String> cmd = new ArrayList<>();
                cmd.add(exe.getPath());
                cmd.add(new File(root, "bin/witmesh.mjs").getPath());
                cmd.add("start");
                ProcessBuilder pb = new ProcessBuilder(cmd).directory(root).redirectErrorStream(true).redirectOutput(log);
                Map<String, String> env = pb.environment();
                File home = Environment.getExternalStorageDirectory();
                env.put("HOME", home.getPath());
                env.put("WITMESH_HOME", data.getPath());
                env.put("TMPDIR", getCacheDir().getPath());
                env.put("PATH", "/system/bin:/system/xbin:/product/bin:/apex/com.android.runtime/bin" + (BuildConfig.EDITION.equals("root") ? ":/sbin:/su/bin:/debug_ramdisk:/data/adb/ksu/bin:/data/adb/ap/bin" : ""));
                env.put("LD_LIBRARY_PATH", lib);
                env.put("WITMESH_ANDROID_BRIDGE", "http://127.0.0.1:" + bridge.port());
                env.put("WITMESH_ANDROID_TOKEN", bridge.token());
                env.put("WITMESH_ANDROID_EDITION", BuildConfig.EDITION);
                env.put("WITMESH_DEVICE_NAME", deviceName());
                env.put("WITMESH_NET_BIN", new File(lib, "libwitmeshnet.so").getPath());
                env.put("WITMESH_NET_NETWORK_FILE", NetworkReporter.file(this).getPath());
                env.put("WITMESH_APP_VERSION", BuildConfig.VERSION_NAME);
                if (BuildConfig.DEBUG) {
                    // debug builds only (the emulator tests): the network component can be pointed at a private test network
                    File te = new File(getFilesDir(), "test-env.properties");
                    if (te.exists()) {
                        java.util.Properties pr = new java.util.Properties();
                        try (java.io.FileInputStream in = new java.io.FileInputStream(te)) { pr.load(in); }
                        for (String k : new String[]{"WITMESH_NET_CONTROL_URL", "WITMESH_NET_AUTHKEY"}) if (pr.getProperty(k) != null) env.put(k, pr.getProperty(k));
                    }
                }
                node = pb.start();
                final Process mine = node;
                for (long until = System.currentTimeMillis() + 60_000; System.currentTimeMillis() < until && mine.isAlive() && url.isEmpty(); ) {
                    if (urlFile.exists()) {
                        String u = new String(Files.readAllBytes(urlFile.toPath()), StandardCharsets.UTF_8).trim();
                        if (u.startsWith("http://127.0.0.1:")) { url = u; error = ""; }
                    }
                    Thread.sleep(150);
                }
                int code = mine.waitFor();
                url = "";
                if (!stopping) error = "the agent stopped (" + code + "): " + tail(log);
            } catch (Throwable t) {
                url = "";
                if (!stopping) error = String.valueOf(t.getMessage());
                Log.e(TAG, "core", t);
            }
            node = null;
            if (stopping) break;
            quick = System.currentTimeMillis() - began < 20_000 ? quick + 1 : 0;
            try { Thread.sleep(Math.min(30_000, 1500L * (1 + quick * quick))); } catch (InterruptedException e) { break; }
        }
    }

    private static String deviceName() {
        String m = Build.MODEL == null ? "Android" : Build.MODEL.trim();
        String b = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.trim();
        return (b.isEmpty() || m.toLowerCase().startsWith(b.toLowerCase()) ? m : b + " " + m);
    }

    private static String tail(File f) {
        try {
            byte[] b = Files.readAllBytes(f.toPath());
            String s = new String(b, Math.max(0, b.length - 600), Math.min(600, b.length), StandardCharsets.UTF_8).trim();
            int i = s.lastIndexOf('\n', Math.max(0, s.length() - 300));
            return i > 0 ? s.substring(i + 1) : s;
        } catch (Throwable t) {
            return "";
        }
    }

    /** The core that came inside this build of the app, unpacked once per build into the app's private storage. */
    private void unpack(File root) throws Exception {
        long built = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
        File stamp = new File(root, ".stamp");
        String want = BuildConfig.VERSION_NAME + ":" + built;
        if (stamp.exists() && want.equals(new String(Files.readAllBytes(stamp.toPath()), StandardCharsets.UTF_8))) return;
        delete(root);
        root.mkdirs();
        String base = root.getCanonicalPath() + File.separator;
        byte[] buf = new byte[65536];
        try (InputStream in = getAssets().open("witmesh-core.zip"); ZipInputStream z = new ZipInputStream(in)) {
            for (ZipEntry e; (e = z.getNextEntry()) != null; ) {
                File out = new File(root, e.getName());
                if (!out.getCanonicalPath().startsWith(base)) throw new Exception("bad entry in the core archive");
                if (e.isDirectory()) { out.mkdirs(); continue; }
                out.getParentFile().mkdirs();
                try (FileOutputStream o = new FileOutputStream(out)) {
                    for (int n; (n = z.read(buf)) > 0; ) o.write(buf, 0, n);
                }
            }
        }
        try (FileOutputStream o = new FileOutputStream(stamp)) { o.write(want.getBytes(StandardCharsets.UTF_8)); }
    }

    private static void delete(File f) {
        File[] list = f.listFiles();
        if (list != null) for (File c : list) delete(c);
        f.delete();
    }

    static String newToken() {
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }
}
