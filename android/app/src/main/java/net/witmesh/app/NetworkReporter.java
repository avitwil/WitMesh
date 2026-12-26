package net.witmesh.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

/**
 * Tells the built-in Tailscale component what the phone's network looks like. Android does not let an app's native
 * code list the network interfaces (Android 11+), so the app writes them to a file the component reads, again on every
 * change. The approach and the shape of the data are WitBox's (net/mobile).
 */
final class NetworkReporter {
    private static final String TAG = "WitMeshNet";
    private static ConnectivityManager cm;
    private static ConnectivityManager.NetworkCallback callback;

    private NetworkReporter() {}

    static File file(Context c) {
        return new File(c.getFilesDir(), "network.json");
    }

    static synchronized void start(Context c) {
        final Context app = c.getApplicationContext();
        write(app);
        if (callback != null) return;
        try {
            cm = app.getSystemService(ConnectivityManager.class);
            callback = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { later(app); }
                @Override public void onLost(Network n) { later(app); }
                @Override public void onLinkPropertiesChanged(Network n, LinkProperties lp) { later(app); }
            };
            cm.registerDefaultNetworkCallback(callback);
        } catch (Throwable t) {
            Log.w(TAG, "network callback: " + t);
        }
    }

    private static void later(final Context app) {
        new Thread(() -> {
            try { Thread.sleep(400); } catch (InterruptedException ignored) { } // the addresses settle a moment after the event
            write(app);
        }, "witmesh-net-change").start();
    }

    private static synchronized void write(Context app) {
        try {
            if (cm == null) cm = app.getSystemService(ConnectivityManager.class);
            File f = file(app), tmp = new File(f.getPath() + ".tmp");
            try (FileOutputStream o = new FileOutputStream(tmp)) {
                o.write(network(cm).toString().getBytes(StandardCharsets.UTF_8));
            }
            if (!tmp.renameTo(f)) Log.w(TAG, "cannot replace " + f);
        } catch (Throwable t) {
            Log.w(TAG, "network: " + t);
        }
    }

    /** {ifaces:[{name,index,mtu,up,broadcast,loopback,p2p,multicast,addrs:["ip/prefix"]}], default, gateway, at} */
    static JSONObject network(ConnectivityManager cm) throws Exception {
        JSONArray ifaces = new JSONArray();
        java.util.Enumeration<NetworkInterface> all = NetworkInterface.getNetworkInterfaces();
        for (NetworkInterface ni : all == null ? Collections.<NetworkInterface>emptyList() : Collections.list(all)) {
            try {
                JSONArray addrs = new JSONArray();
                boolean broadcast = false;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (a == null) continue;
                    String host = a.getHostAddress();
                    if (host == null) continue;
                    int zone = host.indexOf('%'); // fe80::1%wlan0
                    addrs.put((zone >= 0 ? host.substring(0, zone) : host) + "/" + ia.getNetworkPrefixLength());
                    if (ia.getBroadcast() != null) broadcast = true;
                }
                ifaces.put(new JSONObject().put("name", ni.getName()).put("index", ni.getIndex()).put("mtu", ni.getMTU())
                        .put("up", ni.isUp()).put("broadcast", broadcast).put("loopback", ni.isLoopback())
                        .put("p2p", ni.isPointToPoint()).put("multicast", ni.supportsMulticast()).put("addrs", addrs));
            } catch (Throwable ignored) { // an interface that went away while we were looking
            }
        }
        String def = "", gateway = "";
        Network active = cm == null ? null : cm.getActiveNetwork();
        LinkProperties lp = active == null ? null : cm.getLinkProperties(active);
        NetworkCapabilities caps = active == null ? null : cm.getNetworkCapabilities(active);
        if (lp != null && caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            if (lp.getInterfaceName() != null) def = lp.getInterfaceName();
            for (RouteInfo r : lp.getRoutes()) {
                if (r.isDefaultRoute() && r.getGateway() instanceof Inet4Address && !r.getGateway().isAnyLocalAddress()) {
                    gateway = r.getGateway().getHostAddress();
                    break;
                }
            }
        }
        return new JSONObject().put("ifaces", ifaces).put("default", def).put("gateway", gateway).put("at", System.currentTimeMillis());
    }
}
