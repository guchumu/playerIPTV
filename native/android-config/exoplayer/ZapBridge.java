package PACKAGE_NAME;

import android.content.Context;
import android.content.Intent;

/**
 * Avisa al proceso principal (WebView) de que el mando pide canal +/−.
 * PlayerActivity/Vlc corren en :exo/:vlc; el menú escucha el broadcast.
 */
public final class ZapBridge {
    private ZapBridge() {}

    public static String action(Context ctx) {
        return ctx.getPackageName() + ".ZAP_CHANNEL";
    }

    public static void send(Context ctx, int delta) {
        if (ctx == null || delta == 0) return;
        try {
            Intent i = new Intent(action(ctx));
            i.setPackage(ctx.getPackageName());
            i.putExtra("delta", delta);
            ctx.sendBroadcast(i);
        } catch (Throwable ignored) {}
    }
}
