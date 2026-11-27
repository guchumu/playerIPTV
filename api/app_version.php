<?php
/**
 * Versión mínima del APK nativo vs la web.
 * La web (listas, UI, HLS proxy) se actualiza sola con git pull.
 * El buffer de Exo/VLC vive en el APK: si playerBuild del aparato
 * es menor que requiredPlayerBuild, la web avisa para descargar.
 */
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('Access-Control-Allow-Origin: *');

echo json_encode(array(
    'requiredPlayerBuild' => 3,
    'tvApk' => 'downloads/tv.apk',
    'androidApk' => 'downloads/android.apk',
    'downloadsPage' => 'downloads/',
    'note' => 'Buffer IPTV (Exo/VLC). La web no necesita reinstalar.',
));
