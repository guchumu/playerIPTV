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
 * Sin esto Exo arranca al filo y se corta en cuanto falla un segmento.
 */
@UnstableApi
public final class ExoLiveTune {
    /** Segundos mínimos de colchón que Exo intenta mantener. */
    public static final int MIN_BUFFER_MS = 20_000;
    /** Tope de buffer (en vivo el origen no da más de unos pocos segmentos). */
    public static final int MAX_BUFFER_MS = 60_000;
    /** No arrancar hasta tener esto (evita el primer corte a los 2 s). */
    public static final int PLAYBACK_MS = 3_500;
    /** Tras un underrun, no reanudar hasta tener esto. */
    public static final int REBUFFER_MS = 6_000;
    /** Reproducir ~N ms por detrás del borde vivo = carrerilla real. */
    public static final long LIVE_TARGET_OFFSET_MS = 28_000L;
    public static final long LIVE_MIN_OFFSET_MS = 16_000L;
    public static final long LIVE_MAX_OFFSET_MS = 70_000L;
    /** Si lleva buffering más de esto, se recarga el mismo canal. */
    public static final long STALL_RELOAD_MS = 8_000L;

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
        private boolean armed;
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
                // Un READY limpio deja margen para futuros stalls.
                if (reloads > 0) reloads--;
            }
        }

        public void cancel() {
            handler.removeCallbacks(fire);
        }
    }
}
