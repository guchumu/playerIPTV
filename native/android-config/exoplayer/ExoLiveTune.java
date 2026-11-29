package PACKAGE_NAME;

import android.os.Handler;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.LoadControl;

/**
 * Buffer y desfase del vivo pensados para IPTV (listas cortas, red irregular).
 *
 * Ojo: un targetOffset de 20–30 s con playlists de 3–4 segmentos deja a Exo
 * en BUFFERING eterno (no hay ventana para “ir tan atrás”). Valores moderados
 * + arranque pronto: imagen ya, y colchón mientras suena.
 */
@UnstableApi
public final class ExoLiveTune {
    /** Colchón que Exo intenta mantener una vez en marcha. */
    public static final int MIN_BUFFER_MS = 12_000;
    /** Tope de buffer (el origen IPTV rara vez da más). */
    public static final int MAX_BUFFER_MS = 45_000;
    /** Arrancar en cuanto haya esto (no esperar el minBuffer entero). */
    public static final int PLAYBACK_MS = 1_800;
    /** Tras un underrun, reanudar con esto. */
    public static final int REBUFFER_MS = 3_500;
    /**
     * Desfase respecto al borde vivo. ~8–12 s suele caber en listas IPTV;
     * 28 s no: muchos canales solo publican ~15–20 s de ventana.
     */
    public static final long LIVE_TARGET_OFFSET_MS = 10_000L;
    public static final long LIVE_MIN_OFFSET_MS = 4_000L;
    public static final long LIVE_MAX_OFFSET_MS = 35_000L;
    /** Si lleva buffering de más, recargar el mismo MediaItem. */
    public static final long STALL_RELOAD_MS = 12_000L;

    private ExoLiveTune() {}

    public static LoadControl loadControl() {
        return new DefaultLoadControl.Builder()
            .setBufferDurationsMs(MIN_BUFFER_MS, MAX_BUFFER_MS, PLAYBACK_MS, REBUFFER_MS)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build();
    }

    public static MediaItem mediaItem(String url, @Nullable String mime) {
        String tipo = mime == null ? "" : mime.trim();
        if (tipo.isEmpty()) {
            String lower = url == null ? "" : url.toLowerCase();
            if (lower.contains(".m3u8")) tipo = MimeTypes.APPLICATION_M3U8;
            else tipo = MimeTypes.VIDEO_MP2T;
        }
        MediaItem.Builder b = new MediaItem.Builder().setUri(url).setMimeType(tipo);
        if (MimeTypes.APPLICATION_M3U8.equals(tipo) || (url != null && url.toLowerCase().contains(".m3u8"))) {
            b.setLiveConfiguration(
                new MediaItem.LiveConfiguration.Builder()
                    .setTargetOffsetMs(LIVE_TARGET_OFFSET_MS)
                    .setMinOffsetMs(LIVE_MIN_OFFSET_MS)
                    .setMaxOffsetMs(LIVE_MAX_OFFSET_MS)
                    .build()
            );
        }
        return b.build();
    }

    /**
     * Si el player se queda en BUFFERING demasiado tiempo, vuelve a preparar
     * el mismo MediaItem (típico en IPTV cuando un segmento llega tarde).
     */
    public static final class StallWatch {
        private final ExoPlayer player;
        private final Handler handler = new Handler(Looper.getMainLooper());
        private int reloads;
        private final Runnable fire = new Runnable() {
            @Override
            public void run() {
                if (player == null) return;
                if (player.getPlaybackState() != Player.STATE_BUFFERING) return;
                if (reloads >= 4) return;
                reloads++;
                try {
                    MediaItem item = player.getCurrentMediaItem();
                    if (item == null) return;
                    long pos = player.getCurrentPosition();
                    player.setMediaItem(item, /* resetPosition= */ false);
                    player.prepare();
                    if (pos > 0 && !player.isCurrentMediaItemLive()) {
                        player.seekTo(pos);
                    }
                    player.setPlayWhenReady(true);
                } catch (Throwable ignored) {}
            }
        };

        public StallWatch(ExoPlayer player) {
            this.player = player;
        }

        public void onState(int state) {
            handler.removeCallbacks(fire);
            if (state == Player.STATE_BUFFERING) {
                handler.postDelayed(fire, STALL_RELOAD_MS);
            } else if (state == Player.STATE_READY) {
                if (reloads > 0) reloads--;
            }
        }

        public void cancel() {
            handler.removeCallbacks(fire);
        }
    }
}
