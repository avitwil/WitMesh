package net.witmesh.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;

import org.json.JSONObject;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * "Is the person holding the phone its owner?" Android asks, with the fingerprint (or the face the phone trusts as
 * much); where none is set up, with the screen lock. The agent cannot answer this for the user: the answer comes from
 * Android to the app, never through the agent's process.
 */
public class AuthActivity extends Activity {
    private static final BlockingQueue<String> answers = new ArrayBlockingQueue<>(1);
    private static final Object one = new Object(); // one question at a time
    private static volatile long current; // the question that is being asked now: an answer to an older one is dropped
    private boolean answered;
    private long mine;

    static JSONObject ask(Context c, String reason) throws Exception {
        KeyguardManager kg = c.getSystemService(KeyguardManager.class);
        if (kg == null || !kg.isDeviceSecure()) throw new Bridge.Fail("this phone has no fingerprint and no screen lock set up, so it cannot confirm that it is you", "none");
        synchronized (one) {
            // the window may be coming back to the front this very moment (the sheet of the question before just closed)
            for (long until = System.currentTimeMillis() + 4000; (MainActivity.instance == null || !MainActivity.resumed) && System.currentTimeMillis() < until; ) Thread.sleep(100);
            if (MainActivity.instance == null || !MainActivity.resumed) throw new Bridge.Fail("open WitMesh on the phone to confirm that it is you");
            long id = ++current;
            answers.clear();
            c.startActivity(new Intent(c, AuthActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION).putExtra("reason", reason).putExtra("id", id));
            String r = answers.poll(110, TimeUnit.SECONDS);
            boolean ok = "ok".equals(r);
            return new JSONObject().put("verified", ok).put("why", ok ? "" : r == null ? "timeout" : r);
        }
    }

    private void done(String r) {
        if (answered) return;
        answered = true;
        if (mine == current) answers.offer(r);
        finish();
        overridePendingTransition(0, 0);
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        mine = getIntent().getLongExtra("id", 0);
        String reason = getIntent().getStringExtra("reason");
        if (reason == null || reason.isEmpty() || reason.equals("WitMesh")) reason = getString(R.string.auth_default);
        if (Build.VERSION.SDK_INT < 28) { // before Android 9 there is no system fingerprint sheet: the screen lock is asked
            KeyguardManager kg = getSystemService(KeyguardManager.class);
            Intent i = kg == null ? null : kg.createConfirmDeviceCredentialIntent(getString(R.string.auth_title), reason);
            if (i == null) { done("none"); return; }
            startActivityForResult(i, 1);
            return;
        }
        BiometricPrompt.Builder pb = new BiometricPrompt.Builder(this).setTitle(getString(R.string.auth_title)).setSubtitle(reason);
        if (Build.VERSION.SDK_INT >= 30) {
            pb.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        } else if (Build.VERSION.SDK_INT == 29) {
            pb.setDeviceCredentialAllowed(true);
        } else {
            pb.setNegativeButton(getString(R.string.cancel), getMainExecutor(), (d, w) -> done("refused"));
        }
        try {
            pb.build().authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    done("ok");
                }

                @Override
                public void onAuthenticationError(int code, CharSequence text) {
                    done(code == BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS || code == BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT || code == BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL ? "none" : "refused");
                }
            });
        } catch (Throwable t) {
            done("none");
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == 1) done(res == RESULT_OK ? "ok" : "refused");
    }

    @Override
    protected void onDestroy() {
        if (!answered && isFinishing() && mine == current) answers.offer("refused");
        super.onDestroy();
    }
}
