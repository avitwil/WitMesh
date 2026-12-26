package net.witmesh.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.net.InetAddress;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The agent's browser on the phone: a web view of its own that is never shown, with the two operations the agent's
 * browser tools are made of (go to an address; run a script in the page and get its value). It can never reach this
 * phone itself (loopback, where WitMesh's own interface listens): those addresses are refused before any request.
 */
final class WebTool {
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static WebView view;
    private static volatile CountDownLatch loading;
    private static volatile String loadError;

    private WebTool() {}

    static JSONObject perform(Context c, JSONObject a) throws Exception {
        switch (a.optString("op")) {
            case "open":
                open(c, a.getString("url"));
                return new JSONObject();
            case "eval":
                return eval(c, a.getString("expression"));
            case "close":
                main.post(() -> { if (view != null) { view.destroy(); view = null; } });
                return new JSONObject();
            default:
                throw new Bridge.Fail("unknown browser operation");
        }
    }

    static boolean local(String host) {
        if (host == null) return true;
        String h = host.toLowerCase().replaceAll("^\\[|\\]$", "");
        if (h.equals("localhost") || h.endsWith(".localhost") || h.equals("0.0.0.0") || h.equals("::") || h.equals("::1")) return true;
        if (h.matches("^[0-9.]+$") || h.contains(":")) {
            try {
                InetAddress ip = InetAddress.getByName(h); // a literal address: no lookup happens
                return ip.isLoopbackAddress() || ip.isAnyLocalAddress();
            } catch (Throwable t) {
                return true;
            }
        }
        return false;
    }

    private static boolean allowed(Uri u) {
        String s = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
        if (s.equals("data") || s.equals("blob") || s.equals("about")) return true;
        return (s.equals("https") || s.equals("http")) && !local(u.getHost());
    }

    @SuppressLint("SetJavaScriptEnabled")
    private static WebView ensure(Context c) {
        if (view != null) return view;
        WebView w = new WebView(c.getApplicationContext());
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setUserAgentString(s.getUserAgentString().replace("; wv)", ")").replaceAll(" Version/\\d+\\.\\d+", ""));
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false);
        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !allowed(r.getUrl()); // also keeps the page from handing an address to another app
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (allowed(r.getUrl())) return null;
                return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", new java.util.HashMap<>(), new ByteArrayInputStream(new byte[0]));
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap icon) {
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                CountDownLatch l = loading;
                if (l != null) l.countDown();
            }

            @Override
            public void onReceivedError(WebView v, android.webkit.WebResourceRequest r, android.webkit.WebResourceError e) {
                if (r.isForMainFrame()) loadError = String.valueOf(e.getDescription());
            }
        });
        int wpx = 1080, hpx = 2200;
        w.measure(View.MeasureSpec.makeMeasureSpec(wpx, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(hpx, View.MeasureSpec.EXACTLY));
        w.layout(0, 0, wpx, hpx);
        view = w;
        return w;
    }

    private static void open(final Context c, final String url) throws Exception {
        Uri u = Uri.parse(url);
        if (!allowed(u)) throw new Bridge.Fail(local(u.getHost()) ? "the agent's browser does not open addresses on this phone itself" : "the agent's browser opens only http and https addresses");
        final CountDownLatch done = new CountDownLatch(1);
        loading = done;
        loadError = null;
        main.post(() -> ensure(c).loadUrl(url));
        boolean ok = done.await(45, TimeUnit.SECONDS);
        Thread.sleep(700); // scripts that fill the page after it loads
        if (loadError != null && !ok) throw new Bridge.Fail("the page did not load: " + loadError);
        if (!ok) throw new Bridge.Fail("the page did not finish loading in 45 seconds");
        if (loadError != null) { String e = loadError; loadError = null; throw new Bridge.Fail("the page did not load: " + e); }
    }

    private static JSONObject eval(final Context c, String expression) throws Exception {
        final String js = "(function(){try{return JSON.stringify({v:eval(" + JSONObject.quote(expression) + ")})}catch(e){return JSON.stringify({e:String(e&&e.message||e)})}})()";
        final AtomicReference<String> got = new AtomicReference<>();
        final CountDownLatch done = new CountDownLatch(1);
        main.post(() -> ensure(c).evaluateJavascript(js, v -> { got.set(v); done.countDown(); }));
        if (!done.await(25, TimeUnit.SECONDS)) throw new Bridge.Fail("the page did not answer");
        String raw = got.get();
        if (raw == null || raw.equals("null")) throw new Bridge.Fail("no page is open");
        JSONObject r = new JSONObject(String.valueOf(new org.json.JSONTokener(raw).nextValue())); // the value arrives as a JSON string
        if (r.has("e")) throw new Bridge.Fail("script error: " + r.getString("e"));
        return new JSONObject().put("value", r.opt("v"));
    }
}
