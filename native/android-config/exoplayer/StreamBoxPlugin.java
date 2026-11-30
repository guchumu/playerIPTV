package PACKAGE_NAME;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.Executors;

/**
 * Dice a la web si este aparato es televisor (leanback) o móvil.
 *
 * El WebView de Android TV manda un User-Agent de Chrome de móvil, sin la
 * palabra "TV", así que core.js no puede adivinarlo. Aquí se mira
 * FEATURE_LEANBACK / UI_MODE_TYPE_TELEVISION y se inyecta
 * window.StreamBoxNative antes de que corra ningún script de la página.
 */
@CapacitorPlugin(name = "StreamBox")
public class StreamBoxPlugin extends Plugin {

    private static final String UA_MARCA = " StreamBoxTV/1.0 Leanback";

    static boolean esGoogleStreamer() {
        // Google TV Streamer 4K (2024), código kirkwood / GRS6B, SoC MediaTek.
        // Ahí ExoPlayer + WebView abortan; el resto de teles van con Exo.
        String blob = (
            val(Build.DEVICE) + " " +
            val(Build.MODEL) + " " +
            val(Build.PRODUCT) + " " +
            val(Build.BOARD) + " " +
            val(Build.HARDWARE) + " " +
            val(Build.FINGERPRINT)
        ).toLowerCase();
        if (blob.contains("kirkwood") || blob.contains("grs6b")) return true;
        if (blob.contains("streamer") && blob.contains("google") && !blob.contains("chromecast")) {
            return true;
        }
        return false;
    }

    static String motorReproductor(Context ctx) {
        if (!esTelevisor(ctx)) return "exo";
        return esGoogleStreamer() ? "vlc" : "exo";
    }

    private static String val(String s) {
        return s == null ? "" : s;
    }

    static boolean esTelevisor(Context ctx) {
        // Build TV → siempre tele. Si la APK “móvil” se instala en una tele,
        // leanback / UI_MODE_TELEVISION también cuentan (antes return false cortaba eso).
        try {
            if (BuildConfig.STREAMBOX_TV) return true;
        } catch (Throwable ignored) {}
        if (ctx == null) return false;
        PackageManager pm = ctx.getPackageManager();
        if (pm != null) {
            if (pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return true;
            if (pm.hasSystemFeature("android.software.leanback")) return true;
            if (pm.hasSystemFeature("android.software.leanback_only")) return true;
        }
        try {
            UiModeManager ui = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
            if (ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) {
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    /** Sube esto cuando el buffer/player nativo cambie de verdad (avisar APK vieja). */
    public static final int PLAYER_BUILD = 7;

    static String versionName(Context ctx) {
        if (ctx == null) return "";
        try {
            PackageInfo pi;
            if (Build.VERSION.SDK_INT >= 33) {
                pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), PackageManager.PackageInfoFlags.of(0));
            } else {
                pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            }
            return pi != null && pi.versionName != null ? pi.versionName : "";
        } catch (Exception e) {
            return "";
        }
    }

    static String scriptNativo(Context ctx, boolean isTv) {
        String flavor = isTv ? "tv" : "mobile";
        boolean streamer = isTv && esGoogleStreamer();
        String engine = streamer ? "vlc" : "exo";
        String ver = versionName(ctx).replace("'", "").replace("\\", "");
        return "(function(){try{"
            + "window.StreamBoxNative=Object.assign({},window.StreamBoxNative||{},{isTv:"
            + (isTv ? "true" : "false")
            + ",flavor:'"
            + flavor
            + "',hasExo:true,exo:true,hasVlc:true,googleStreamer:"
            + (streamer ? "true" : "false")
            + ",engine:'"
            + engine
            + "',versionName:'"
            + ver
            + "',playerBuild:"
            + PLAYER_BUILD
            + "});"
            + (isTv
                ? "document.documentElement.classList.add('is-native-tv','login-landscape');"
                    + "try{localStorage.setItem('streambox_device_kind','tv');localStorage.setItem('streambox_channel_view','grid');}catch(e){}"
                    + "function a(){if(document.body){document.body.classList.add('is-tv','layout-pc','channels-as-grid','tv-channels-open');document.body.classList.remove('is-mobile','use-settings-menu');}}"
                    + "a();"
                    + "if(!document.body)document.addEventListener('DOMContentLoaded',a);"
                : "try{if(!/Leanback|Android TV|SMART-TV|AFT|BRAVIA|MIBOX|SHIELD|StreamBoxTV/i.test(navigator.userAgent||'')){document.documentElement.classList.remove('is-native-tv');}}catch(e){}"
                    + "function b(){try{var tv=/Leanback|Android TV|SMART-TV|AFT|BRAVIA|MIBOX|SHIELD|StreamBoxTV/i.test(navigator.userAgent||'');if(tv){document.documentElement.classList.add('is-native-tv');if(document.body){document.body.classList.add('is-tv','layout-pc','channels-as-grid');document.body.classList.remove('is-mobile');}}else if(document.body){document.body.classList.remove('is-tv');}}catch(e){}}"
                    + "b();")
            + "}catch(e){}})();";
    }

    @Override
    public void load() {
        Context ctx = getContext();
        boolean isTv = esTelevisor(ctx);
        WebView webView = getBridge().getWebView();
        if (webView == null) return;

        String js = scriptNativo(ctx, isTv);
        if (isTv) {
            String ua = webView.getSettings().getUserAgentString();
            if (ua != null && !ua.contains("StreamBoxTV")) {
                webView.getSettings().setUserAgentString(ua + UA_MARCA);
            }
        }

        boolean injected = false;
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            for (String origin : origenes(webView)) {
                try {
                    WebViewCompat.addDocumentStartJavaScript(webView, js, Collections.singleton(origin));
                    injected = true;
                } catch (Exception ignored) {}
            }
        }
        // Por si DOCUMENT_START_SCRIPT no existe o falla: inyectar al cargar.
        final String jsFinal = js;
        webView.post(() -> {
            try {
                webView.evaluateJavascript(jsFinal, null);
            } catch (Exception ignored) {}
        });
        if (!injected) {
            // nada más: evaluateJavascript cubre el caso
        }
    }

    private Set<String> origenes(WebView webView) {
        Set<String> out = new LinkedHashSet<>();
        out.add("https://acortador.vip");
        out.add("http://localhost");
        out.add("https://localhost");
        try {
            String loaded = webView.getUrl();
            if (loaded != null && loaded.startsWith("http")) {
                Uri u = Uri.parse(loaded);
                if (u.getScheme() != null && u.getHost() != null) {
                    out.add(u.getScheme() + "://" + u.getHost());
                }
            }
        } catch (Exception ignored) {}
        try {
            String server = getBridge().getServerUrl();
            if (server != null && server.startsWith("http")) {
                Uri u = Uri.parse(server);
                if (u.getScheme() != null && u.getHost() != null) {
                    out.add(u.getScheme() + "://" + u.getHost());
                }
            }
        } catch (Exception ignored) {}
        try {
            String app = getBridge().getAppUrl();
            if (app != null && app.startsWith("http")) {
                Uri u = Uri.parse(app);
                if (u.getScheme() != null && u.getHost() != null) {
                    out.add(u.getScheme() + "://" + u.getHost());
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject ret = new JSObject();
        boolean isTv = esTelevisor(getContext());
        boolean streamer = isTv && esGoogleStreamer();
        ret.put("isTv", isTv);
        ret.put("flavor", isTv ? "tv" : "mobile");
        ret.put("hasExo", true);
        ret.put("exo", true);
        ret.put("hasVlc", true);
        ret.put("googleStreamer", streamer);
        ret.put("engine", streamer ? "vlc" : "exo");
        ret.put("versionName", versionName(getContext()));
        ret.put("playerBuild", PLAYER_BUILD);
        call.resolve(ret);
    }

    @PluginMethod
    public void openNetworkSettings(PluginCall call) {
        Activity act = getActivity();
        if (act == null) {
            call.reject("Sin actividad");
            return;
        }
        try {
            Intent i = new Intent(android.provider.Settings.ACTION_WIRELESS_SETTINGS);
            act.startActivity(i);
            call.resolve();
        } catch (Throwable ignored) {
            try {
                Intent i = new Intent(android.provider.Settings.ACTION_SETTINGS);
                act.startActivity(i);
                call.resolve();
            } catch (Throwable t) {
                call.reject("No se pudieron abrir los ajustes");
            }
        }
    }

    /**
     * Descarga el APK (con progreso) e inicia el instalador del sistema.
     */
    @PluginMethod
    public void installApk(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Falta la URL del APK");
            return;
        }
        final Context ctx = getContext();
        final Activity act = getActivity();
        if (ctx == null || act == null) {
            call.reject("Sin actividad");
            return;
        }
        emitApk("downloading", 0, null);
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                final File listo = descargarApk(ctx, url.trim());
                act.runOnUiThread(() -> {
                    try {
                        pedirPermisoInstalar(ctx, act);
                        lanzarInstalador(ctx, act, listo);
                        emitApk("installing", 100, null);
                        JSObject ok = new JSObject();
                        ok.put("ok", true);
                        call.resolve(ok);
                    } catch (Throwable t) {
                        String msg = t.getMessage() != null ? t.getMessage() : "No se pudo instalar";
                        emitApk("error", 0, msg);
                        call.reject(msg);
                    }
                });
            } catch (Throwable t) {
                final String msg = t.getMessage() != null ? t.getMessage() : "No se pudo descargar";
                act.runOnUiThread(() -> {
                    emitApk("error", 0, msg);
                    call.reject(msg);
                });
            }
        });
    }

    /**
     * Abre la URL del APK: el sistema la descarga / muestra el instalador.
     * En TV no depende de Chrome (ACTION_VIEW + tipo APK).
     */
    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Falta la URL");
            return;
        }
        Activity act = getActivity();
        Context ctx = getContext();
        if (act == null || ctx == null) {
            call.reject("Sin actividad");
            return;
        }
        final String u = url.trim();
        final boolean isApk = u.toLowerCase().contains(".apk");
        // En TV ACTION_VIEW(http…apk) abre el navegador → “página no disponible”.
        // Para APK: DownloadManager primero.
        if (isApk) {
            try {
                android.app.DownloadManager dm =
                    (android.app.DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) throw new IllegalStateException("Sin DownloadManager");
                android.app.DownloadManager.Request req =
                    new android.app.DownloadManager.Request(Uri.parse(u));
                req.setMimeType("application/vnd.android.package-archive");
                req.setNotificationVisibility(
                    android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                );
                req.setAllowedOverMetered(true);
                req.setAllowedOverRoaming(true);
                req.setTitle("StreamBox IPTV");
                req.setDescription("Descargando actualización");
                req.setDestinationInExternalFilesDir(
                    ctx, android.os.Environment.DIRECTORY_DOWNLOADS, "streambox-update.apk"
                );
                long id = dm.enqueue(req);
                JSObject ok = new JSObject();
                ok.put("ok", true);
                ok.put("downloadManager", true);
                ok.put("id", id);
                call.resolve(ok);
                return;
            } catch (Throwable ignored) {}
        }
        try {
            Uri uri = Uri.parse(u);
            Intent i = new Intent(Intent.ACTION_VIEW);
            if (isApk) {
                i.setDataAndType(uri, "application/vnd.android.package-archive");
            } else {
                i.setData(uri);
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            act.startActivity(i);
            call.resolve();
        } catch (Throwable t) {
            String msg = t.getMessage() != null ? t.getMessage() : "No se pudo abrir";
            call.reject(msg);
        }
    }

    private void emitApk(String status, int progress, String error) {
        try {
            JSObject ev = new JSObject();
            ev.put("status", status);
            ev.put("progress", progress);
            if (error != null) ev.put("error", error);
            notifyListeners("apkInstall", ev);
        } catch (Throwable ignored) {}
    }

    private static void pedirPermisoInstalar(Context ctx, Activity act) {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            PackageManager pm = ctx.getPackageManager();
            if (pm != null && !pm.canRequestPackageInstalls()) {
                Intent perm = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                act.startActivity(perm);
            }
        } catch (Throwable ignored) {}
    }

    private File descargarApk(Context ctx, String urlStr) throws Exception {
        File dir = new File(ctx.getCacheDir(), "apk-updates");
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IllegalStateException("Sin carpeta de descarga");
        }
        File out = new File(dir, "streambox-update.apk");
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(180000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", "StreamBoxIPTV/" + PLAYER_BUILD);
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new IllegalStateException("HTTP " + code);
        }
        long total = -1;
        try {
            total = conn.getContentLengthLong();
        } catch (Throwable ignored) {
            total = conn.getContentLength();
        }
        long leidos = 0;
        int lastPct = -1;
        long lastEmit = 0;
        try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                fos.write(buf, 0, n);
                leidos += n;
                int pct;
                if (total > 0) {
                    pct = (int) Math.min(99, (leidos * 100L) / total);
                } else {
                    pct = (int) Math.min(95, leidos / (450 * 1024));
                }
                long now = System.currentTimeMillis();
                if (pct != lastPct && (now - lastEmit >= 200 || pct >= 99)) {
                    lastPct = pct;
                    lastEmit = now;
                    emitApk("downloading", pct, null);
                }
            }
            fos.flush();
        } finally {
            conn.disconnect();
        }
        if (!out.isFile() || out.length() < 1024) {
            throw new IllegalStateException("APK vacío o incompleto");
        }
        emitApk("downloading", 100, null);
        return out;
    }

    private static void lanzarInstalador(Context ctx, Activity act, File apk) {
        Uri uri = uriApk(ctx, apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        act.startActivity(intent);
    }

    private static Uri uriApk(Context ctx, File apk) {
        String[] authorities = new String[] {
            ctx.getPackageName() + ".fileprovider",
            ctx.getPackageName() + ".provider",
            ctx.getPackageName() + ".capacitor.fileprovider",
        };
        for (String auth : authorities) {
            try {
                return FileProvider.getUriForFile(ctx, auth, apk);
            } catch (Throwable ignored) {}
        }
        if (Build.VERSION.SDK_INT < 24) {
            return Uri.fromFile(apk);
        }
        throw new IllegalStateException("Sin FileProvider para el APK");
    }
}
