package net.witmesh.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The window: the same interface as on Windows and Linux (served by the agent on this phone, on loopback), shown in a
 * web view. Nothing else is ever loaded into it; an address outside it (the Tailscale sign-in page, a link in an
 * answer) opens in the phone's browser.
 */
public class MainActivity extends Activity {
    static volatile MainActivity instance;
    static volatile boolean resumed;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private LinearLayout wait;
    private TextView waitText;
    private Button retry;
    private String loaded = "";
    private PermissionRequest pendingMic;
    private ValueCallback<Uri[]> pendingFiles;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        instance = this;
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.bg));
        root.setFitsSystemWindows(true);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.bg));
        web.setVisibility(View.INVISIBLE);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // the agent's spoken answers start without a tap
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setTextZoom(100);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (mine(u)) return false;
                if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Throwable ignored) { }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                web.setVisibility(View.VISIBLE);
                wait.setVisibility(View.GONE);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                runOnUiThread(() -> {
                    boolean mic = false;
                    for (String r : req.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) mic = true;
                    if (!mic || !mine(req.getOrigin())) { req.deny(); return; }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        pendingMic = req;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 3);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = cb;
                try {
                    startActivityForResult(p.createIntent(), 5);
                } catch (Throwable t) {
                    pendingFiles = null;
                    return false;
                }
                return true;
            }
        });
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        wait = new LinearLayout(this);
        wait.setOrientation(LinearLayout.VERTICAL);
        wait.setGravity(Gravity.CENTER);
        int pad = (int) (28 * getResources().getDisplayMetrics().density);
        wait.setPadding(pad, pad, pad, pad);
        waitText = new TextView(this);
        waitText.setTextColor(Color.parseColor("#9a9aa2"));
        waitText.setTextSize(16);
        waitText.setGravity(Gravity.CENTER);
        waitText.setText(R.string.starting);
        wait.addView(waitText);
        retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setVisibility(View.GONE);
        retry.setOnClickListener(v -> { CoreService.error = ""; retry.setVisibility(View.GONE); waitText.setText(R.string.starting); startCore(); CoreService.restart(); });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = pad / 2;
        wait.addView(retry, lp);
        root.addView(wait, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !Prefs.toolOn(this, "asked_notifications")) {
            Prefs.setTool(this, "asked_notifications", true);
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4);
        }
        startCore();
        main.post(tick);
    }

    private void startCore() {
        try {
            startForegroundService(new Intent(this, CoreService.class));
        } catch (Throwable t) {
            CoreService.error = String.valueOf(t.getMessage());
        }
    }

    private static boolean mine(Uri u) {
        String url = CoreService.url;
        if (url.isEmpty() || u == null) return false;
        Uri me = Uri.parse(url);
        return "http".equals(u.getScheme()) && "127.0.0.1".equals(u.getHost()) && u.getPort() == me.getPort();
    }

    // The agent's address is known once it is up; it changes when the agent was started again.
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (isDestroyed()) return;
            String url = CoreService.url, err = CoreService.error;
            if (!url.isEmpty() && !url.equals(loaded)) {
                loaded = url;
                web.loadUrl(url);
            } else if (url.isEmpty() && !loaded.isEmpty()) { // the agent went away: wait for it on the plain screen
                loaded = "";
                web.setVisibility(View.INVISIBLE);
                wait.setVisibility(View.VISIBLE);
                waitText.setText(R.string.starting);
                retry.setVisibility(View.GONE);
            }
            if (url.isEmpty() && !err.isEmpty()) {
                waitText.setText(getString(R.string.failed) + "\n\n" + err);
                retry.setVisibility(View.VISIBLE);
            }
            main.postDelayed(this, url.isEmpty() ? 250 : 1500);
        }
    };

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (web != null) {
            web.onResume();
            web.evaluateJavascript("window.dispatchEvent(new Event('wm-app-resume'))", null); // the settings screen reads what the user switched on meanwhile
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (instance == this) instance = null;
        main.removeCallbacks(tick);
        if (web != null) web.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (web == null) { moveTaskToBack(true); return; }
        // Back closes what is open inside the window first (a menu, a sheet, a settings page); with nothing open the app
        // goes to the background and the agent keeps working
        web.evaluateJavascript("(function(){try{return !!(window.wmBack&&window.wmBack())}catch(e){return false}})()", v -> {
            if ("true".equals(v)) return;
            if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
        });
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == 3 && pendingMic != null) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) pendingMic.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else pendingMic.deny();
            pendingMic = null;
        }
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('wm-app-resume'))", null);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == 5 && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            pendingFiles = null;
        }
    }
}
