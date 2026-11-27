package PACKAGE_NAME;

import java.util.ArrayList;

/**
 * Opciones de LibVLC para directo IPTV en Android TV.
 *
 * Evitar --aout=opensles y --avcodec-hw=none: en Google Streamer (MediaTek)
 * esas dos han llegado a abortar el proceso al pulsar un canal.
 *
 * Caching ~10 s: con 2 s el vivo iba al filo y se cortaba sin parar.
 */
public final class VlcOptions {
    /** Colchón de red / vivo (ms). */
    public static final String CACHING_MS = "10000";

    private VlcOptions() {}

    public static ArrayList<String> base() {
        ArrayList<String> opts = new ArrayList<>();
        opts.add("--audio-time-stretch");
        opts.add("--network-caching=" + CACHING_MS);
        opts.add("--live-caching=" + CACHING_MS);
        opts.add("--file-caching=" + CACHING_MS);
        opts.add("--http-reconnect");
        opts.add("--http-continuous");
        opts.add("--no-stats");
        opts.add("--no-skip-frames");
        opts.add("--no-drop-late-frames");
        return opts;
    }
}
