package net.witmesh.app;

import android.content.Context;
import android.content.Intent;
import android.media.AudioFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Voice on the phone, with what the phone already has: Android's speech recognition turns a recorded sentence into
 * text, and the phone's own voice reads the agent's answer into a sound file the app's window plays. The window is the
 * same one as on Windows; only these two engines differ.
 */
final class Speech {
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static TextToSpeech tts;
    private static volatile int ttsState; // 0 not started, 1 ready, -1 not available

    private Speech() {}

    /** Recognition from a recording needs Android 13 (before it Android listens only to the microphone itself). */
    static boolean canListen(Context c) {
        return Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isRecognitionAvailable(c);
    }

    static synchronized boolean canSpeak(Context c) {
        if (ttsState == 0) {
            final CountDownLatch up = new CountDownLatch(1);
            final Context app = c.getApplicationContext();
            main.post(() -> tts = new TextToSpeech(app, st -> { ttsState = st == TextToSpeech.SUCCESS ? 1 : -1; up.countDown(); }));
            try { if (!up.await(8, TimeUnit.SECONDS)) ttsState = -1; } catch (InterruptedException e) { ttsState = -1; }
        }
        return ttsState == 1;
    }

    static void say(Context c, String text, double rate, String lang, File out) throws Exception {
        if (!canSpeak(c)) throw new Bridge.Fail("this phone has no voice installed", "none");
        synchronized (Speech.class) {
            Locale want = lang.equals("en") ? Locale.US : new Locale("he", "IL");
            int ok = tts.setLanguage(want);
            if (ok == TextToSpeech.LANG_MISSING_DATA || ok == TextToSpeech.LANG_NOT_SUPPORTED) {
                if (lang.equals("en") || tts.setLanguage(new Locale("iw", "IL")) < TextToSpeech.LANG_AVAILABLE)
                    throw new Bridge.Fail("the phone's voice does not have " + (lang.equals("en") ? "English" : "Hebrew") + " installed (Android settings: text-to-speech output)", "none");
            }
            tts.setSpeechRate((float) rate);
            final CountDownLatch done = new CountDownLatch(1);
            final AtomicReference<String> err = new AtomicReference<>();
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { }
                @Override public void onDone(String id) { done.countDown(); }
                @Override public void onError(String id) { err.set("the phone's voice failed"); done.countDown(); }
            });
            out.getParentFile().mkdirs();
            if (tts.synthesizeToFile(text, new Bundle(), out, "wm" + System.nanoTime()) != TextToSpeech.SUCCESS) throw new Bridge.Fail("the phone's voice failed");
            if (!done.await(35, TimeUnit.SECONDS)) throw new Bridge.Fail("the phone's voice did not answer");
            if (err.get() != null) throw new Bridge.Fail(err.get());
        }
    }

    /** 16-bit mono sound from one sampling rate to another (straight lines between the samples: enough for speech). */
    static byte[] resample(byte[] in, int from, int to) {
        if (from == to || from <= 0) return in;
        int n = in.length / 2, m = (int) ((long) n * to / from);
        byte[] out = new byte[m * 2];
        for (int i = 0; i < m; i++) {
            double x = (double) i * from / to;
            int a = (int) x, b = Math.min(n - 1, a + 1);
            double f = x - a;
            int sa = (short) ((in[2 * a] & 0xff) | in[2 * a + 1] << 8), sb = (short) ((in[2 * b] & 0xff) | in[2 * b + 1] << 8);
            int v = (int) Math.round(sa + (sb - sa) * f);
            out[2 * i] = (byte) v;
            out[2 * i + 1] = (byte) (v >> 8);
        }
        return out;
    }

    /** One recorded sentence (WAV, 16-bit mono) to text. */
    static String transcribe(final Context c, File wav, final String lang) throws Exception {
        if (!canListen(c)) throw new Bridge.Fail(Build.VERSION.SDK_INT < 33 ? "voice conversations need Android 13 or newer on this phone" : "this phone has no speech recognition service", "none");
        final int rate = 16000; // what Android's recognisers take from a recording
        final byte[] pcm;
        try (FileInputStream in = new FileInputStream(wav)) {
            byte[] all = new byte[(int) wav.length()];
            int got = 0;
            for (int n; got < all.length && (n = in.read(all, got, all.length - got)) > 0; ) got += n;
            if (got < 46) return "";
            int from = (all[24] & 0xff) | (all[25] & 0xff) << 8 | (all[26] & 0xff) << 16 | (all[27] & 0xff) << 24;
            int at = 12;
            while (at + 8 <= got && !(all[at] == 'd' && all[at + 1] == 'a' && all[at + 2] == 't' && all[at + 3] == 'a'))
                at += 8 + ((all[at + 4] & 0xff) | (all[at + 5] & 0xff) << 8 | (all[at + 6] & 0xff) << 16 | (all[at + 7] & 0xff) << 24);
            at = Math.min(got, at + 8);
            pcm = resample(java.util.Arrays.copyOfRange(all, at, got), from, rate);
        }
        final ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
        final CountDownLatch done = new CountDownLatch(1);
        final AtomicReference<String> text = new AtomicReference<>(""), err = new AtomicReference<>();
        final AtomicReference<SpeechRecognizer> rec = new AtomicReference<>();
        main.post(() -> {
            try {
                SpeechRecognizer r = SpeechRecognizer.createSpeechRecognizer(c.getApplicationContext());
                rec.set(r);
                r.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle b) { }
                    @Override public void onBeginningOfSpeech() { }
                    @Override public void onRmsChanged(float v) { }
                    @Override public void onBufferReceived(byte[] b) { }
                    @Override public void onEndOfSpeech() { }
                    @Override public void onPartialResults(Bundle b) { }
                    @Override public void onEvent(int i, Bundle b) { }

                    @Override
                    public void onError(int code) {
                        // nothing heard is an empty sentence, not a failure
                        android.util.Log.i("WitMesh", "speech recognition ended with code " + code);
                        if (code != SpeechRecognizer.ERROR_NO_MATCH && code != SpeechRecognizer.ERROR_SPEECH_TIMEOUT) err.set("speech recognition failed (" + code + ")");
                        done.countDown();
                    }

                    @Override
                    public void onResults(Bundle b) {
                        ArrayList<String> l = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        if (l != null && !l.isEmpty()) text.set(l.get(0));
                        done.countDown();
                    }
                });
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang.equals("en") ? "en-US" : "he-IL")
                        .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0])
                        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                        .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, rate);
                r.startListening(i);
            } catch (Throwable t) {
                err.set(String.valueOf(t.getMessage()));
                done.countDown();
            }
        });
        Thread feed = new Thread(() -> {
            try (OutputStream o = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                // a few times faster than speech, in pieces: a recogniser that gets a whole sentence in one instant hears nothing
                for (int at = 0, step = rate / 5; at < pcm.length && done.getCount() > 0; at += step) {
                    o.write(pcm, at, Math.min(step, pcm.length - at));
                    Thread.sleep(25);
                }
                o.write(new byte[rate * 2]); // a second of silence, so the recogniser hears the sentence end
            } catch (Throwable ignored) {
            }
        }, "witmesh-stt-feed");
        feed.start();
        boolean ok = done.await(40, TimeUnit.SECONDS);
        main.post(() -> { SpeechRecognizer r = rec.get(); if (r != null) try { r.destroy(); } catch (Throwable ignored) { } });
        try { pipe[0].close(); } catch (Throwable ignored) { }
        if (!ok) throw new Bridge.Fail("speech recognition did not answer");
        if (err.get() != null) throw new Bridge.Fail(err.get());
        return text.get();
    }
}
