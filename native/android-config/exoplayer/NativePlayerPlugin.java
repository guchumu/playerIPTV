package PACKAGE_NAME;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.media.audiofx.LoudnessEnhancer;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.ui.PlayerView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Reproductor nativo en el teléfono.
 *
 * Nunca monta ExoPlayer sobre el WebView: Media3 y el WebView comparten GPU,
 * y un MPEG-TS de IPTV aborta el proceso entero (la app “se cierra”).
 * El canal abre PlayerActivity en el proceso :exo; si el descodificador peta,
 * el menú sigue vivo. En TV el plugin es TvPlayerPlugin.
 */
@UnstableApi
@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    private static final String UA = "VLC/3.0.16 LibVLC/3.0.16";

    private ExoPlayer exoPlayer;
    private PlayerView exoView;
    private View overlay;
    private LoudnessEnhancer exoBoost;
    private ExoLiveTune.StallWatch stallWatch;
    private boolean useVlc;
    private boolean fullscreen = false;
    private int boxX, boxY, boxW, boxH;
    private OnBackPressedCallback backCallback;
    private String lastUrl = "";
    private String lastTitle = "";
    private String lastMime = "";
    private String lastEngine = "exo";
    private float lastVolume = 1f;
    private boolean receiverOn;

    private final android.content.BroadcastReceiver finishedReceiver =
        new android.content.BroadcastReceiver() {
            @Override
            public void onReceive(android.content.Context context, Intent intent) {
                if (intent == null) return;
                String action = intent.getAction();
                if (action != null && action.endsWith(".ZAP_CHANNEL")) {
                    emitZap(intent.getIntExtra("delta", 0));
                    return;
                }
                emit(true, false);
            }
        };

    @Override
    public void load() {
        if (receiverOn) return;
        android.content.Context ctx = getContext();
        if (ctx == null) return;
        try {
            android.content.IntentFilter filter = new android.content.IntentFilter();
            filter.addAction(ctx.getPackageName() + ".EXO_FINISHED");
            filter.addAction(ctx.getPackageName() + ".VLC_FINISHED");
            filter.addAction(ZapBridge.action(ctx));
            if (Build.VERSION.SDK_INT >= 33) {
                ctx.registerReceiver(finishedReceiver, filter, android.content.Context.RECEIVER_NOT_EXPORTED);
            } else {
                ctx.registerReceiver(finishedReceiver, filter);
            }
            receiverOn = true;
        } catch (Throwable ignored) {}
    }

    private static String normalizarEngine(String raw, boolean tvDefaultVlc) {
        if (raw == null || raw.trim().isEmpty()) return tvDefaultVlc ? "vlc" : "exo";
        String e = raw.trim().toLowerCase();
        if ("exo".equals(e) || "exoplayer".equals(e) || "media3".equals(e)) return "exo";
        if ("vlc".equals(e) || "libvlc".equals(e)) return "vlc";
        return tvDefaultVlc ? "vlc" : "exo";
    }

    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Falta la URL del canal");
            return;
        }
        String title = call.getString("title", "");
        String mime = call.getString("mime", "");
        Double boostRaw = call.getDouble("audioBoost");
        if (boostRaw != null) AudioBoost.last = AudioBoost.clamp(boostRaw.floatValue());
        Activity act = getActivity();
        if (act == null) {
            call.reject("Sin actividad");
            return;
        }
        boolean tv = StreamBoxPlugin.esTelevisor(act);
        String motor = StreamBoxPlugin.motorReproductor(act);
        lastEngine = motor;
        act.runOnUiThread(() -> {
            try {
                rememberBox(call);
                lastUrl = url;
                lastTitle = title == null ? "" : title;
                lastMime = mime == null ? "" : mime;
                useVlc = "vlc".equals(motor);
                soltar();
                if (tv) {
                    lanzarActivity(url, lastTitle, lastMime, motor, false);
                } else {
                    lanzarActivity(url, lastTitle, lastMime, "exo", false);
                }
                emit(false, true);
                call.resolve(ok(true, true));
            } catch (Throwable t) {
                String msg = t.getMessage() != null ? t.getMessage() : "No se pudo abrir el reproductor";
                call.reject(msg);
            }
        });
    }

    @PluginMethod
    public void setVolumeBoost(PluginCall call) {
        Double boostRaw = call.getDouble("audioBoost");
        float boost = AudioBoost.clamp(boostRaw == null ? AudioBoost.last : boostRaw.floatValue());
        AudioBoost.last = boost;
        Activity act = getActivity();
        android.content.Context ctx = getContext();
        if (ctx != null) {
            try {
                Intent i = new Intent(ctx.getPackageName() + ".AUDIO_BOOST");
                i.setPackage(ctx.getPackageName());
                i.putExtra("audioBoost", boost);
                ctx.sendBroadcast(i);
            } catch (Throwable ignored) {}
        }
        if (act == null) {
            call.resolve();
            return;
        }
        act.runOnUiThread(() -> {
            applyExoBoost();
            applyExoVolume();
            call.resolve();
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        Double raw = call.getDouble("volume");
        float v = raw == null ? lastVolume : raw.floatValue();
        if (v < 0f) v = 0f;
        if (v > 1f) v = 1f;
        lastVolume = v;
        Activity act = getActivity();
        if (act == null) {
            call.resolve();
            return;
        }
        act.runOnUiThread(() -> {
            applyExoVolume();
            call.resolve();
        });
    }

    @PluginMethod
    public void setFullscreen(PluginCall call) {
        boolean wantFs = Boolean.TRUE.equals(call.getBoolean("fullscreen", false));
        Activity act = getActivity();
        if (act == null) {
            call.resolve(ok(overlay != null, wantFs));
            return;
        }
        act.runOnUiThread(() -> {
            rememberBox(call);
            if (StreamBoxPlugin.esTelevisor(act)) {
                if (wantFs && lastUrl != null && !lastUrl.isEmpty()) {
                    String motor = StreamBoxPlugin.motorReproductor(act);
                    lastEngine = motor;
                    useVlc = "vlc".equals(motor);
                    lanzarActivity(lastUrl, lastTitle, lastMime, motor, false);
                    emit(false, true);
                    call.resolve(ok(true, true));
                    return;
                }
                if (!wantFs) {
                    stopVlcProcess();
                    stopExoProcess();
                    PlayerActivity.stopNow();
                }
                call.resolve(ok(true, false));
                return;
            }
            if (overlay == null) {
                call.resolve(ok(false, wantFs));
                return;
            }
            applyLayout(wantFs);
            emit(false, wantFs);
            call.resolve(ok(true, wantFs));
        });
    }

    @PluginMethod
    public void layout(PluginCall call) {
        Activity act = getActivity();
        if (act == null || StreamBoxPlugin.esTelevisor(act)) {
            call.resolve();
            return;
        }
        act.runOnUiThread(() -> {
            rememberBox(call);
            if (overlay != null && !fullscreen) applyLayout(false);
            call.resolve();
        });
    }

    @PluginMethod
    public void enterPip(PluginCall call) {
        Activity act = getActivity();
        if (act == null) {
            call.reject("Sin actividad");
            return;
        }
        if (StreamBoxPlugin.esTelevisor(act) || Build.VERSION.SDK_INT < 26) {
            call.reject("PiP no disponible");
            return;
        }
        act.runOnUiThread(() -> {
            try {
                if (lastUrl == null || lastUrl.isEmpty()) {
                    call.reject("Nada en reproducción");
                    return;
                }
                lanzarActivity(lastUrl, lastTitle, lastMime, "exo", true);
                call.resolve(ok(true, true));
            } catch (Throwable t) {
                call.reject(t.getMessage() != null ? t.getMessage() : "PiP no disponible");
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Activity act = getActivity();
        PlayerActivity.stopNow();
        stopVlcProcess();
        stopExoProcess();
        if (act == null) {
            call.resolve();
            return;
        }
        act.runOnUiThread(() -> {
            soltar();
            emit(true, false);
            call.resolve();
        });
    }

    @PluginMethod
    public void getEngine(PluginCall call) {
        JSObject ret = new JSObject();
        boolean tv = StreamBoxPlugin.esTelevisor(getContext());
        ret.put("engine", lastEngine != null && !lastEngine.isEmpty() ? lastEngine : (tv ? "vlc" : "exo"));
        ret.put("isTv", tv);
        ret.put("hasExo", true);
        ret.put("hasVlc", true);
        call.resolve(ret);
    }

    private JSObject ok(boolean playing, boolean fs) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("playing", playing);
        ret.put("fullscreen", fs);
        ret.put("engine", useVlc || "vlc".equals(lastEngine) ? "vlc" : "exo");
        return ret;
    }

    private void emit(boolean stopped, boolean fs) {
        JSObject ev = new JSObject();
        ev.put("stopped", stopped);
        ev.put("fullscreen", fs);
        ev.put("engine", useVlc || "vlc".equals(lastEngine) ? "vlc" : "exo");
        notifyListeners("nativePlayer", ev);
    }

    private void emitZap(int delta) {
        if (delta == 0) return;
        JSObject ev = new JSObject();
        ev.put("zap", delta);
        ev.put("fullscreen", true);
        ev.put("engine", useVlc || "vlc".equals(lastEngine) ? "vlc" : "exo");
        notifyListeners("nativePlayer", ev);
    }

    private void rememberBox(PluginCall call) {
        WebView web = getBridge() != null ? getBridge().getWebView() : null;
        if (web == null) return;
        ViewGroup parent = (ViewGroup) web.getParent();
        int[] loc = new int[2];
        int[] parentLoc = new int[2];
        web.getLocationInWindow(loc);
        if (parent != null) parent.getLocationInWindow(parentLoc);
        double vw = num(call, "vw", web.getWidth());
        double vh = num(call, "vh", web.getHeight());
        if (vw < 1) vw = Math.max(1, web.getWidth());
        if (vh < 1) vh = Math.max(1, web.getHeight());
        int mappedX = (int) Math.round(num(call, "left", 0) / vw * web.getWidth());
        int mappedY = (int) Math.round(num(call, "top", 0) / vh * web.getHeight());
        boxX = loc[0] - parentLoc[0] + mappedX;
        boxY = loc[1] - parentLoc[1] + mappedY;
        boxW = Math.max(120, (int) Math.round(num(call, "width", 320) / vw * web.getWidth()));
        boxH = Math.max(68, (int) Math.round(num(call, "height", 180) / vh * web.getHeight()));
    }

    private static double num(PluginCall call, String key, double fallback) {
        Double v = call.getDouble(key);
        return v == null ? fallback : v;
    }

    private boolean ensureOverlay() {
        Activity act = getActivity();
        WebView web = getBridge() != null ? getBridge().getWebView() : null;
        if (act == null || web == null) return false;
        ViewGroup parent = (ViewGroup) web.getParent();
        if (parent == null) return false;
        if (overlay != null && exoPlayer != null) return true;
        if (overlay != null) soltar();
        return ensureExo(act, parent);
    }

    private boolean ensureExo(Activity act, ViewGroup parent) {
        try {
        exoView = (PlayerView) act.getLayoutInflater().inflate(R.layout.overlay_player, parent, false);
        exoView.setBackgroundColor(Color.BLACK);
        exoView.setUseController(false);
        exoView.setFocusable(false);
        exoView.setFocusableInTouchMode(false);

        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setUserAgent(UA)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(20000);

        DefaultExtractorsFactory extractors = new DefaultExtractorsFactory()
            .setTsExtractorFlags(
                DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                    | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
            );

        exoPlayer = new ExoPlayer.Builder(act)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(http, extractors))
            .setLoadControl(ExoLiveTune.loadControl())
            .build();
        stallWatch = new ExoLiveTune.StallWatch(exoPlayer);
        exoView.setPlayer(exoPlayer);
        exoPlayer.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(PlaybackException error) {
                notifyListeners("nativePlayer", errorEvent(error));
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (stallWatch != null) stallWatch.onState(playbackState);
            }

            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                applyExoBoost();
            }
        });

        overlay = exoView;
        parent.addView(overlay, new FrameLayout.LayoutParams(boxW, boxH));
        wireOverlayKeys();
        wireBackCallback(act);
        return true;
        } catch (Throwable t) {
            try {
                soltar();
            } catch (Throwable ignored) {}
            return false;
        }
    }

    private void wireOverlayKeys() {
        if (overlay == null) return;
        overlay.setOnKeyListener((v, keyCode, event) -> {
            if (event.getAction() != KeyEvent.ACTION_DOWN) return false;
            if (!fullscreen) return false;
            if (keyCode != KeyEvent.KEYCODE_BACK && keyCode != KeyEvent.KEYCODE_ESCAPE) return false;
            applyLayout(false);
            emit(false, false);
            return true;
        });
    }

    private void wireBackCallback(Activity act) {
        if (backCallback == null && act instanceof ComponentActivity) {
            ComponentActivity ca = (ComponentActivity) act;
            backCallback = new OnBackPressedCallback(false) {
                @Override
                public void handleOnBackPressed() {
                    if (fullscreen && overlay != null) {
                        applyLayout(false);
                        emit(false, false);
                    }
                }
            };
            ca.getOnBackPressedDispatcher().addCallback(ca, backCallback);
        }
    }

    private JSObject errorEvent(PlaybackException error) {
        JSObject ev = new JSObject();
        ev.put("stopped", false);
        ev.put("fullscreen", fullscreen);
        ev.put("engine", useVlc ? "vlc" : "exo");
        ev.put("error", error == null ? "error" : String.valueOf(error.getMessage()));
        return ev;
    }

    private void applyLayout(boolean fs) {
        if (overlay == null) return;
        fullscreen = fs;
        ViewGroup.LayoutParams raw = overlay.getLayoutParams();
        FrameLayout.LayoutParams lp = raw instanceof FrameLayout.LayoutParams
            ? (FrameLayout.LayoutParams) raw
            : new FrameLayout.LayoutParams(boxW, boxH);
        if (fs) {
            lp.width = ViewGroup.LayoutParams.MATCH_PARENT;
            lp.height = ViewGroup.LayoutParams.MATCH_PARENT;
            lp.leftMargin = 0;
            lp.topMargin = 0;
            if (exoView != null) {
                exoView.setUseController(true);
                exoView.setFocusable(true);
                exoView.setFocusableInTouchMode(true);
                exoView.requestFocus();
            }
        } else {
            lp.width = boxW;
            lp.height = boxH;
            lp.leftMargin = boxX;
            lp.topMargin = boxY;
            if (exoView != null) {
                exoView.setUseController(false);
                exoView.setFocusable(false);
                exoView.clearFocus();
            }
            WebView web = getBridge() != null ? getBridge().getWebView() : null;
            if (web != null) web.requestFocus();
        }
        overlay.setLayoutParams(lp);
        overlay.bringToFront();
        overlay.setVisibility(View.VISIBLE);
        if (backCallback != null) backCallback.setEnabled(fs);
    }

    private void playExo(String url, String mime) {
        if (exoPlayer == null) return;
        if (stallWatch != null) stallWatch.cancel();
        MediaItem item = ExoLiveTune.mediaItem(url, mime);
        exoPlayer.setMediaItem(item);
        exoPlayer.prepare();
        exoPlayer.setPlayWhenReady(true);
        applyExoVolume();
        applyExoBoost();
    }

    private void applyExoVolume() {
        try {
            if (exoPlayer != null) exoPlayer.setVolume(lastVolume);
        } catch (Throwable ignored) {}
    }

    private void applyExoBoost() {
        try {
            exoBoost = AudioBoost.attach(exoPlayer, exoBoost, AudioBoost.last);
        } catch (Throwable ignored) {
            exoBoost = null;
        }
    }

    private void stopVlcProcess() {
        android.content.Context ctx = getContext();
        if (ctx == null) return;
        try {
            Intent i = new Intent(ctx.getPackageName() + ".STOP_VLC");
            i.setPackage(ctx.getPackageName());
            ctx.sendBroadcast(i);
        } catch (Throwable ignored) {}
    }

    private void stopExoProcess() {
        android.content.Context ctx = getContext();
        if (ctx == null) return;
        try {
            Intent i = new Intent(ctx.getPackageName() + ".STOP_EXO");
            i.setPackage(ctx.getPackageName());
            ctx.sendBroadcast(i);
        } catch (Throwable ignored) {}
    }

    private void lanzarActivity(String url, String title, String mime, String engine, boolean pip) {
        Activity act = getActivity();
        android.content.Context ctx = getContext();
        if (ctx == null) return;
        boolean wantVlc = "vlc".equals(normalizarEngine(engine, StreamBoxPlugin.esTelevisor(ctx)));
        if (wantVlc) {
            Intent intent = new Intent();
            intent.setClassName(ctx.getPackageName(), ctx.getPackageName() + ".VlcPlayerActivity");
            intent.putExtra("url", url);
            intent.putExtra("title", title == null ? "" : title);
            intent.putExtra("audioBoost", AudioBoost.last);
            intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (act != null) act.startActivity(intent);
            else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            return;
        }
        Intent intent = new Intent();
        intent.setClassName(ctx.getPackageName(), ctx.getPackageName() + ".PlayerActivity");
        intent.putExtra(PlayerActivity.EXTRA_URL, url);
        intent.putExtra(PlayerActivity.EXTRA_TITLE, title == null ? "" : title);
        intent.putExtra(PlayerActivity.EXTRA_MIME, mime == null ? "" : mime);
        intent.putExtra("audioBoost", AudioBoost.last);
        intent.putExtra(PlayerActivity.EXTRA_PIP, pip);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (act != null) act.startActivity(intent);
        else {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        }
    }

    private void soltar() {
        fullscreen = false;
        if (stallWatch != null) {
            stallWatch.cancel();
            stallWatch = null;
        }
        if (overlay != null) {
            ViewGroup parent = (ViewGroup) overlay.getParent();
            if (parent != null) parent.removeView(overlay);
            overlay = null;
        }
        if (exoView != null) {
            exoView.setPlayer(null);
            exoView = null;
        }
        if (exoPlayer != null) {
            exoPlayer.release();
            exoPlayer = null;
        }
        if (exoBoost != null) {
            try {
                exoBoost.release();
            } catch (Throwable ignored) {}
            exoBoost = null;
        }
        if (backCallback != null) backCallback.setEnabled(false);
    }
}
