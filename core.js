/*******************************************************
 * STREAMBOX IPTV - CORE.JS (backup que funcionaba + mejoras)
 * Login por QR (carga remota), get.php output=ts, parseM3U, mpegts/HLS / ExoPlayer|LibVLC
 *******************************************************/

if (!window.CSS) window.CSS = {};
if (!CSS.escape) {
  CSS.escape = function (value) {
    return String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  };
}
if (!String.prototype.normalize) {
  String.prototype.normalize = function () {
    return String(this);
  };
}
if (!String.prototype.padStart) {
  String.prototype.padStart = function (targetLength, padString) {
    const str = String(this);
    let len = Number(targetLength) || 0;
    if (str.length >= len) return str;
    let pad = padString == null ? " " : String(padString);
    if (!pad.length) pad = " ";
    const fill = new Array(len - str.length + 1).join(pad);
    return fill.slice(0, len - str.length) + str;
  };
}

const EPG_URL = "epg_api.php";
const APP_VERSION = "1.0.41";
const DNS_XDP_KEY = "streambox_dns_xdp";
const DEBUG_KEY = "streambox_debug";

function debugQueryValue() {
  try {
    return String(new URLSearchParams(window.location.search || "").get("debug") || "").toLowerCase();
  } catch (e) {
    return "";
  }
}

function isStreamBoxDebug() {
  const q = debugQueryValue();
  if (q === "0" || q === "false" || q === "off") return false;
  if (q === "1" || q === "true" || q === "yes") return true;
  try {
    if (window.STREAMBOX_DEBUG === true || window.STREAMBOX_DEBUG === 1 || window.STREAMBOX_DEBUG === "1") return true;
  } catch (e) {}
  try {
    return localStorage.getItem(DEBUG_KEY) === "1";
  } catch (e) {}
  return false;
}

function applyDebugUi() {
  const on = isStreamBoxDebug();
  try {
    document.documentElement.classList.toggle("is-debug", on);
  } catch (e) {}
  document.querySelectorAll(".js-debug-only").forEach((el) => {
    el.hidden = !on;
    el.setAttribute("aria-hidden", on ? "false" : "true");
  });
  if (!on) {
    const overlay = document.getElementById("debugOverlay");
    if (overlay) {
      overlay.classList.remove("is-open");
      overlay.hidden = true;
    }
  }
}

function enableStreamBoxDebug() {
  try {
    localStorage.setItem(DEBUG_KEY, "1");
  } catch (e) {}
  try {
    window.STREAMBOX_DEBUG = true;
  } catch (e) {}
  applyDebugUi();
  refreshListDebug();
  refreshPlayerDebug();
}

(function syncDebugFlagFromUrl() {
  const q = debugQueryValue();
  try {
    if (q === "0" || q === "false" || q === "off") {
      localStorage.removeItem(DEBUG_KEY);
      window.STREAMBOX_DEBUG = false;
    } else if (q === "1" || q === "true" || q === "yes") {
      localStorage.setItem(DEBUG_KEY, "1");
    }
  } catch (e) {}
})();

function appVersion() {
  // Misma cifra en splash y resto: la del APK si existe, si no la de la web.
  try {
    if (window.__STREAMBOX_VERSION) return String(window.__STREAMBOX_VERSION).replace(/^v/i, "").trim();
  } catch (e0) {}
  try {
    const n = window.StreamBoxNative;
    const raw = n && n.versionName ? String(n.versionName).replace(/^v/i, "").trim() : "";
    if (raw) {
      window.__STREAMBOX_VERSION = raw;
      return raw;
    }
  } catch (e) {}
  return APP_VERSION;
}

function applyAppVersion() {
  let raw = null;
  try {
    if (window.__STREAMBOX_VERSION) raw = String(window.__STREAMBOX_VERSION).replace(/^v/i, "").trim();
  } catch (e0) {}
  if (!raw) {
    try {
      const n = window.StreamBoxNative;
      if (n && n.versionName) raw = String(n.versionName).replace(/^v/i, "").trim();
    } catch (e1) {}
  }
  // En APK no pintar la versión web (1.0.xx) antes de conocer la del nativo.
  if (!raw) {
    try {
      if (window.StreamBoxNative || window.Capacitor || document.documentElement.classList.contains("is-native-app")) {
        return;
      }
    } catch (e2) {}
    raw = APP_VERSION;
  }
  const label = "v" + raw;
  document.querySelectorAll("[data-app-version]").forEach((el) => {
    if (el.textContent !== label) el.textContent = label;
  });
}

let currentServer = "";
let hls = null;
let mpegtsPlayer = null;
let nativePlaybackActive = false;
let nativeFullscreen = false;
const BUFFER_KEY = "streambox_buffer";
const GROUP_Q_KEY = "streambox_group_quality";
const AUDIO_BOOST_KEY = "streambox_audio_boost";
const LAST_LIST_KEY = "streambox_last_list";
const SAVED_LISTS_KEY = "streambox_saved_lists";
const ACTIVE_LIST_KEY = "streambox_active_list";
const ALL_LISTS_ID = "__all__";
const LOGOUT_AT_KEY = "streambox_logout_at";
const IGNORE_ASSIGN_KEY = "streambox_ignore_assign";
const VACIAR_TS_KEY = "streambox_vaciar_ts";
const TV_HEADER_COL = -1;
const DEFAULT_BUFFER_SECONDS = 10;
/** Arranque: no esperar el colchón (rompe vivos cortos). Solo un empujón mínimo. */
const PREBUFFER_TARGET_MIN = 0;
const PREBUFFER_TARGET_MAX = 2;
const PREBUFFER_MAX_WAIT_MS = 2500;
const STALL_REFILL_WAIT_MS = 6000;
const STALL_EMPTY_SECONDS = 0.6;
const HLS_MAX_BUFFER_LENGTH = 45;
const HLS_MAX_MAX_BUFFER_LENGTH = 60;
const HLS_LIVE_SYNC_COUNT = 3;
const HLS_LIVE_MAX_LATENCY_COUNT = 10;
const HLS_BACK_BUFFER_LENGTH = 30;
const MPEGTS_STASH_BYTES = 2 * 1024 * 1024;
let currentUser = null;
let channelsData = [];
let categoriesData = {};
let currentCategory = null;
let currentlyPlayingId = null;
let epgIndex = {};
let epgAliases = {};
let epgResolvedIds = {};
let epgLoadedAt = 0;
let epgRefreshTimer = null;
let epgReloadTimer = null;
let epgRetryTimer = null;
let epgRetryIndex = 0;
let epgLastStatus = "sin intentar";
let loginCancelled = false;
let teardownInProgress = false;
let teardownTimer = null;
let liveSession = false;
let logoutRequested = false;
let remoteLoginBusy = false;
let remotePollGen = 0;
const EPG_RETRY_DELAYS = [8000, 20000, 45000, 90000, 180000, 300000];
let channelById = new Map();
let pollingInterval = null;
let remotePollDelayTimer = null;
let lastIgnoreLogFp = "";
let clearListsInProgress = false;
let sessionToken = null;
let activityInterval = null;
let heartbeatInterval = null;
let activeConnection = null;
let savedLists = [];
let activeListId = null;
let listAddPollGen = 0;
let listAddPollTimer = null;
let pendingListName = null;
let listLoadEvents = [];

const video = document.getElementById("videoPlayer");
const spinner = document.getElementById("spinner");
const globalSpinner = document.getElementById("globalSpinner");
const globalSpinnerText = document.getElementById("globalSpinnerText");
const channelsContainer = document.getElementById("channelsContainer");
const categoriesContainer = document.getElementById("categoriesContainer");
const channelColumnTitle = document.getElementById("channelColumnTitle");
const epgNowEl = document.getElementById("epgNow");
const epgNextEl = document.getElementById("epgNext");

let lastParseDebug = null;
let debugZeroCount = 0;
let debugZeroTimer = null;
let debugTitleTaps = 0;
let debugTitleTimer = null;
let currentFocus = { col: 1, row: 0 };

let spinnerClock = null;
let spinnerStartedAt = 0;
let spinnerBaseMsg = "";

function stopSpinnerClock() {
  if (spinnerClock) {
    clearInterval(spinnerClock);
    spinnerClock = null;
  }
}

function showSpinner(show, message) {
  // Ya dentro con canales: no tapar la lista (Validando/Actualizando en segundo plano).
  if (show && liveSession && channelsData.length > 0) {
    stopSpinnerClock();
    if (globalSpinner) {
      globalSpinner.classList.remove("is-visible");
      globalSpinner.hidden = true;
    }
    return;
  }
  if (globalSpinner) {
    globalSpinner.classList.toggle("is-visible", !!show);
    globalSpinner.hidden = !show;
    if (message) spinnerBaseMsg = message;
    if (globalSpinnerText && (message || !show)) {
      globalSpinnerText.textContent = message || spinnerBaseMsg || "Cargando...";
    }
    if (show) {
      refreshListDebug();
      spinnerStartedAt = Date.now();
      stopSpinnerClock();
      spinnerClock = setInterval(() => {
        const s = Math.round((Date.now() - spinnerStartedAt) / 1000);
        if (globalSpinnerText) {
          globalSpinnerText.textContent = (spinnerBaseMsg || "Conectando...") + " · " + s + "s";
        }
        refreshListDebug();
      }, 1000);
      const btn = document.getElementById("spinnerCancelBtn");
      if (btn && isTvLayout()) {
        try {
          btn.focus({ preventScroll: true });
        } catch (e) {
          try {
            btn.focus();
          } catch (err) {}
        }
      }
    } else {
      stopSpinnerClock();
    }
  }
}

// Carga o rebuffering de un canal: solo tapa el vídeo, nunca la aplicación
// entera como hace el spinner global del login.
let bufferingSpinnerTimer = null;

function showVideoSpinner(show, message, skippable) {
  clearTimeout(bufferingSpinnerTimer);
  bufferingSpinnerTimer = null;
  if (spinner) spinner.style.display = show ? "flex" : "none";
  const text = document.getElementById("spinnerText");
  if (text) text.textContent = show ? message || "" : "";
  // El botón de saltar solo tiene sentido mientras se acumula colchón: en una
  // parada por falta de datos no habría nada que mostrar al pulsarlo.
  const skip = document.getElementById("spinnerSkip");
  if (skip) skip.hidden = !(show && skippable);
}

function setLoginStatus(message) {
  const loginError = document.getElementById("loginError");
  if (loginError) loginError.textContent = message || "";
}

function nativeTvFlag() {
  try {
    const n = window.StreamBoxNative;
    if (n && typeof n.isTv !== "undefined") return !!n.isTv;
  } catch (e) {}
  return null;
}

function isNativeApp() {
  try {
    const cap = window.Capacitor;
    if (cap && (typeof cap.isNativePlatform === "function" ? cap.isNativePlatform() : cap.isNative)) return true;
  } catch (e) {}
  try {
    const n = window.StreamBoxNative;
    if (n && (n.hasExo || n.exo || n.hasVlc)) return true;
  } catch (e) {}
  return false;
}

function rememberedDeviceKind() {
  try {
    return localStorage.getItem("streambox_device_kind") || "";
  } catch (e) {
    return "";
  }
}

function rememberDeviceKind(kind) {
  try {
    if (kind === "tv" || kind === "mobile") localStorage.setItem("streambox_device_kind", kind);
  } catch (e) {}
}

function hardwareLooksLikeTv(ua) {
  const s = ua || navigator.userAgent || "";
  return (
    /StreamBoxTV|Leanback/i.test(s) ||
    /AFT|AmazonWebAppPlatform/i.test(s) ||
    (/Android/i.test(s) && /(TV|AOSP|BRAVIA|MIBOX|SHIELD|Android TV|SMART-TV|GoogleTV)/i.test(s)) ||
    /HbbTV|SmartTV|Web0S|Tizen|VIDAA/i.test(s)
  );
}

/** Cualquier APK StreamBox/Capacitor (salvo móvil en vertical estrecho). */
function isStreamBoxApk() {
  try {
    if (window.StreamBoxNative) return true;
  } catch (e) {}
  return isNativeApp();
}

function detectDevice() {
  const ua = navigator.userAgent || "";
  const nativeTv = nativeTvFlag();
  let flavor = "";
  let hasNativePlayer = false;
  try {
    const n = window.StreamBoxNative;
    flavor = (n && n.flavor) || "";
    hasNativePlayer = !!(n && (n.hasExo || n.exo || n.hasVlc || n.versionName || n.playerBuild != null));
  } catch (e) {}
  const apk = isStreamBoxApk() || hasNativePlayer;
  const htmlNativeTv = document.documentElement.classList.contains("is-native-tv");
  const hwTv = hardwareLooksLikeTv(ua);
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  const w = Math.max(window.innerWidth || 0, (window.screen && screen.width) || 0);
  const h = Math.max(window.innerHeight || 0, (window.screen && screen.height) || 0);
  const landscape = w >= h;
  // Solo la APK móvil en vertical estrecho usa layout apilado. El resto (tele) = PC.
  const phonePortraitMobile = flavor === "mobile" && !hwTv && w < 600 && h > w;
  const isTV =
    !phonePortraitMobile &&
    (flavor === "tv" ||
      nativeTv === true ||
      hwTv ||
      htmlNativeTv ||
      rememberedDeviceKind() === "tv" ||
      apk ||
      (!apk && coarse && noHover && w >= 960 && h >= 500));
  const isMobile = phonePortraitMobile || (!isTV && !apk && w <= 768);
  const wasTv = document.body.classList.contains("is-tv");
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (apk) document.documentElement.classList.add("is-native-app");
  document.body.classList.toggle("is-tv", isTV);
  document.body.classList.toggle("is-mobile", isMobile);
  // Única forma de apilar al 100%: force-mobile-stack (teléfono vertical).
  const stackMobile = isMobile && !isTV && !apk;
  document.body.classList.toggle("force-mobile-stack", stackMobile);
  document.body.classList.toggle("layout-pc", !stackMobile);
  if (!stackMobile) document.body.classList.add("channels-as-grid");
  document.body.classList.toggle("is-ios", isIOS);
  document.body.classList.toggle("use-settings-menu", isMobile && !isTV);
  document.body.classList.toggle("is-touch", coarse || "ontouchstart" in window);
  document.documentElement.classList.toggle("is-native-tv", isTV);
  document.documentElement.classList.toggle("login-landscape", landscape || isTV);
  if (isTV) rememberDeviceKind("tv");
  else if (phonePortraitMobile) rememberDeviceKind("mobile");
  if (!isTV) document.body.classList.remove("tv-channels-open");
  applyTvViewport();
  // Siempre reaplicar shell en APK: un resize no debe volver al layout móvil.
  if (isTV || apk || document.body.classList.contains("layout-pc")) forceTvShell();
  applyTvChrome();
  applyAppVersion();
  applySettingsButton();
  try {
    if (typeof syncChannelViewForDevice === "function") syncChannelViewForDevice();
  } catch (e) {}
  if (isTV && !wasTv) {
    try {
      showDeviceId();
    } catch (e) {}
  }
}

async function refreshNativeTvFlag() {
  try {
    const cap = window.Capacitor;
    const plugin = cap && cap.Plugins && cap.Plugins.StreamBox;
    if (!plugin || typeof plugin.getInfo !== "function") return;
    const info = await plugin.getInfo();
    if (!info) return;
    let flavor = info.flavor || (info.isTv ? "tv" : "mobile");
    const w = Math.max(window.innerWidth || 0, (window.screen && screen.width) || 0);
    const h = Math.max(window.innerHeight || 0, (window.screen && screen.height) || 0);
    const phonePortraitMobile = flavor === "mobile" && !hardwareLooksLikeTv() && w < 600 && h > w;
    // En tele (o APK que no sea móvil vertical) → siempre tv para el layout PC.
    if (!phonePortraitMobile) flavor = "tv";
    window.StreamBoxNative = Object.assign({}, window.StreamBoxNative || {}, info, {
      isTv: !phonePortraitMobile,
      flavor: flavor,
      hasExo: true,
      exo: true,
      hasVlc: true,
      playerBuild: info.playerBuild != null ? Number(info.playerBuild) : window.StreamBoxNative && window.StreamBoxNative.playerBuild,
    });
    detectDevice();
    forceTvShell();
    applyUiMode();
    applyAppVersion();
    initNativeEnginePicker();
    try {
      showDeviceId();
    } catch (e2) {}
    // Nunca tapar el splash con el aviso de APK (pantalla azul sin logo).
    if (!isSplashActive()) checkNativeApkUpdate();
  } catch (e) {}
}

/* Clave nueva: un “Más tarde” viejo no debe ocultar la actualización 3 días. */
const APK_UPDATE_SNOOZE_KEY = "streambox_apk_update_snooze_v7";
const APK_SNOOZE_MS = 12 * 60 * 60 * 1000; /* 12 h, no 3 días */
let apkUpdateUrl = "";
let apkUpdateBusy = false;
let apkUpdateFocus = 0;

function nativePlayerBuild() {
  try {
    const n = window.StreamBoxNative && window.StreamBoxNative.playerBuild;
    const v = Number(n);
    return isNaN(v) ? 0 : v;
  } catch (e) {
    return 0;
  }
}

function isApkUpdateOpen() {
  const el = document.getElementById("apkUpdateBanner");
  return !!(el && !el.hidden);
}

function hideApkUpdateBanner() {
  const el = document.getElementById("apkUpdateBanner");
  if (el) el.hidden = true;
  apkUpdateBusy = false;
  setApkUpdateProgress(null);
}

function snoozeApkUpdate() {
  try {
    localStorage.setItem(APK_UPDATE_SNOOZE_KEY, String(Date.now() + APK_SNOOZE_MS));
  } catch (e) {}
  hideApkUpdateBanner();
  showToast("Actualización pospuesta. No se descarga sola.");
}

function apkUpdateActions() {
  return [
    document.getElementById("apkUpdateInstallBtn"),
    document.getElementById("apkUpdateLaterBtn"),
  ].filter((el) => el && !el.hidden && !el.disabled);
}

function focusApkUpdateAction(idx) {
  const actions = apkUpdateActions();
  if (!actions.length) return;
  apkUpdateFocus = Math.max(0, Math.min(actions.length - 1, idx | 0));
  actions.forEach((el, i) => {
    el.classList.toggle("cursor", i === apkUpdateFocus);
    if (i === apkUpdateFocus) {
      try {
        el.focus({ preventScroll: true });
      } catch (e) {
        try {
          el.focus();
        } catch (e2) {}
      }
    }
  });
}

function setApkUpdateStatus(text) {
  const status = document.getElementById("apkUpdateStatus");
  if (!status) return;
  if (!text) {
    status.hidden = true;
    status.textContent = "";
    return;
  }
  status.hidden = false;
  status.textContent = text;
}

function setApkUpdateProgress(pct) {
  const wrap = document.getElementById("apkUpdateProgressWrap");
  const bar = document.getElementById("apkUpdateProgressBar");
  if (!wrap || !bar) return;
  if (pct == null || pct < 0) {
    wrap.hidden = true;
    bar.style.width = "0%";
    return;
  }
  wrap.hidden = false;
  const n = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  bar.style.width = n + "%";
}

function streamBoxPlugin() {
  try {
    const cap = window.Capacitor;
    return (cap && cap.Plugins && cap.Plugins.StreamBox) || null;
  } catch (e) {
    return null;
  }
}

function bindApkInstallListener(plugin) {
  if (!plugin || typeof plugin.addListener !== "function" || plugin.__apkInstallBound) return;
  plugin.__apkInstallBound = true;
  plugin.addListener("apkInstall", (ev) => {
    if (!ev) return;
    if (ev.status === "downloading") {
      const p = typeof ev.progress === "number" ? ev.progress : 0;
      setApkUpdateProgress(p);
      setApkUpdateStatus(p > 0 ? "Descargando… " + p + "%" : "Descargando la app…");
    } else if (ev.status === "installing") {
      setApkUpdateProgress(100);
      setApkUpdateStatus("Abriendo el instalador… Confirma con OK.");
      apkUpdateBusy = false;
    } else if (ev.status === "error") {
      setApkUpdateStatus(ev.error || "Error al instalar. Pulsa Descargar e instalar otra vez.");
      setApkUpdateProgress(null);
      apkUpdateBusy = false;
      focusApkUpdateAction(0);
    }
  });
}

/** Rechaza al fallar o al agotar tiempo (no confundir con withTimeout de caché). */
function withTimeoutReject(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Tiempo agotado")), ms);
    Promise.resolve(promise).then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function apkFileUrl() {
  const flavor = (window.StreamBoxNative && window.StreamBoxNative.flavor) || "";
  const rel =
    flavor === "mobile"
      ? "downloads/android.apk"
      : isTvLayout() || isTvChrome() || flavor === "tv"
        ? "downloads/tv.apk"
        : "downloads/tv.apk";
  try {
    return new URL(rel, window.location.href).href;
  } catch (e) {
    return "https://acortador.vip/player/" + rel;
  }
}

/**
 * Descarga e instala el APK.
 * 1) Plugin nativo installApk (barra de %).
 * 2) openExternal → DownloadManager / instalador.
 * 3) <a download> / iframe (sin intent://: en TV sale “página no disponible”).
 */
async function startApkInstall() {
  if (apkUpdateBusy) apkUpdateBusy = false;
  apkUpdateBusy = true;
  const apkUrl = apkFileUrl();
  apkUpdateUrl = apkUrl;
  setApkUpdateProgress(0);
  setApkUpdateStatus("Descargando APK… 0%");
  const plugin = streamBoxPlugin();
  bindApkInstallListener(plugin);

  if (plugin && typeof plugin.installApk === "function") {
    try {
      await withTimeoutReject(plugin.installApk({ url: apkUrl }), 300000);
      setApkUpdateProgress(100);
      setApkUpdateStatus("Instalador abierto. Confirma con OK.");
      apkUpdateBusy = false;
      return;
    } catch (e) {
      const msg = String((e && (e.message || e.error || e)) || "");
      setApkUpdateStatus("Fallo nativo" + (msg ? ": " + msg : "") + ". Probando otra vía…");
    }
  }

  if (plugin && typeof plugin.openExternal === "function") {
    try {
      const res = await withTimeoutReject(plugin.openExternal({ url: apkUrl }), 15000);
      setApkUpdateProgress(null);
      if (res && res.downloadManager) {
        setApkUpdateStatus("Descarga en curso (barra de notificaciones). Luego ábrela e instala.");
      } else {
        setApkUpdateStatus("Descarga pedida al sistema. Si no empieza, pulsa otra vez.");
      }
      apkUpdateBusy = false;
      focusApkUpdateAction(0);
      return;
    } catch (e) {}
  }

  // Respaldo WebView: enlace con download (mejor que location.href al .apk).
  setApkUpdateProgress(null);
  setApkUpdateStatus("Iniciando descarga… Si no empieza, anota: " + apkUrl.replace(/^https?:\/\//, ""));
  try {
    const a = document.createElement("a");
    a.href = apkUrl;
    a.setAttribute("download", apkUrl.indexOf("android.apk") >= 0 ? "streambox-android.apk" : "streambox-tv.apk");
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        a.remove();
      } catch (e2) {}
    }, 2000);
  } catch (e) {}
  try {
    const iframe = document.createElement("iframe");
    iframe.style.display = "none";
    iframe.src = apkUrl;
    document.body.appendChild(iframe);
    setTimeout(() => {
      try {
        iframe.remove();
      } catch (e3) {}
    }, 8000);
  } catch (e) {}
  apkUpdateBusy = false;
  focusApkUpdateAction(0);
}

function bindApkUpdateUi() {
  const install = document.getElementById("apkUpdateInstallBtn");
  const later = document.getElementById("apkUpdateLaterBtn");
  if (install && !install._bound) {
    install._bound = true;
    install.addEventListener("click", (e) => {
      e.preventDefault();
      startApkInstall(apkUpdateUrl);
    });
  }
  if (later && !later._bound) {
    later._bound = true;
    later.addEventListener("click", snoozeApkUpdate);
  }
}

function handleApkUpdateKeys(e) {
  if (!isApkUpdateOpen()) return false;
  const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  if (arrows.includes(e.key) || isConfirmKey(e) || e.key === "Enter" || e.key === "OK" || e.key === "Select") {
    e.preventDefault();
    e.stopPropagation();
  }
  const actions = apkUpdateActions();
  if (!actions.length) return true;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    focusApkUpdateAction(apkUpdateFocus + 1);
    return true;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    focusApkUpdateAction(apkUpdateFocus - 1);
    return true;
  }
  if (isConfirmKey(e) || e.key === "Enter" || e.key === "OK" || e.key === "Select") {
    const el = actions[apkUpdateFocus] || actions[0];
    if (el) el.click();
    return true;
  }
  return true;
}

async function checkNativeApkUpdate() {
  if (!isNativeApp()) {
    hideApkUpdateBanner();
    return;
  }
  // El overlay de actualización tiene z-index por encima del splash: si sale
  // antes, en TV solo se ve el fondo oscuro (sin logo). Esperar al logo.
  if (isSplashActive()) {
    if (!checkNativeApkUpdate._deferred) {
      checkNativeApkUpdate._deferred = true;
      const wait = () => {
        if (isSplashActive()) {
          setTimeout(wait, 400);
          return;
        }
        checkNativeApkUpdate._deferred = false;
        checkNativeApkUpdate();
      };
      setTimeout(wait, 400);
    }
    return;
  }
  let data = null;
  try {
    const res = await fetch("api/app_version.php?_=" + Date.now(), { cache: "no-store" });
    data = await res.json();
  } catch (e) {
    return;
  }
  const need = Number(data && data.requiredPlayerBuild);
  if (!need || !(need > nativePlayerBuild())) {
    hideApkUpdateBanner();
    return;
  }
  try {
    // Limpiar el snooze antiguo (3 días / otra clave) para que vuelva a salir.
    localStorage.removeItem("streambox_apk_update_snooze");
    const snooze = parseInt(localStorage.getItem(APK_UPDATE_SNOOZE_KEY) || "0", 10) || 0;
    if (snooze > Date.now()) return;
  } catch (e) {}
  const banner = document.getElementById("apkUpdateBanner");
  if (!banner) return;
  apkUpdateUrl = apkFileUrl();
  bindApkUpdateUi();
  banner.hidden = false;
  setApkUpdateProgress(null);
  setApkUpdateStatus("Pulsa Descargar e instalar. Verás el % y luego el instalador.");
  focusApkUpdateAction(0);
}

detectDevice();

function isTvLayout() {
  return document.body.classList.contains("is-tv");
}

function getTvHeaderActions() {
  return [
    document.getElementById("audioBoostBtn"),
    document.getElementById("viewModeBtn"),
    document.getElementById("refreshBtn"),
    document.getElementById("logoutBtn"),
  ].filter(Boolean);
}

function isTvChrome() {
  try {
    const n = window.StreamBoxNative;
    if (n && (n.flavor === "tv" || n.isTv)) return true;
    // flavor=mobile en una tele real: seguir en modo mando / layout PC.
    if (n && n.flavor === "mobile" && !hardwareLooksLikeTv()) return false;
  } catch (e) {}
  return (
    isTvLayout() ||
    document.body.classList.contains("layout-pc") ||
    document.documentElement.classList.contains("is-native-tv") ||
    hardwareLooksLikeTv()
  );
}

// iPhone/iPad (Safari y Chrome/CriOS: ambos son WebKit). mpegts.js@latest y
// hls.js@latest declaran MSE/ManagedMediaSource a partir de iOS 17.1, pero el
// MPEG-TS remuxado no arranca en el iPhone y Chrome encima expone MediaSource
// clásico, que mpegts prefiere y que en iOS no funciona. El camino estable es
// HLS nativo del <video>, con las URLs Xtream .ts pasadas a .m3u8.
function prefersNativeHls() {
  return document.body.classList.contains("is-ios");
}

function applyTvViewport() {
  // No forzar width=1280: en varias teles activaba layout tablet y perdía la cuadrícula.
  try {
    const vp = document.getElementById("streamboxViewport") || document.querySelector('meta[name="viewport"]');
    if (!vp) return;
    const want = "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover";
    if (vp.getAttribute("content") !== want) vp.setAttribute("content", want);
  } catch (e) {}
}

/** Layout PC: categorías | cuadrícula | visor (3 columnas). Nunca apilar al 100%. */
function pcShellCssText() {
  return (
    "html.is-native-app .main-container,body.layout-pc .main-container,body.is-tv .main-container,html.is-native-tv .main-container{" +
    "display:grid!important;flex-direction:unset!important;" +
    "grid-template-columns:minmax(140px,12%) minmax(320px,1.35fr) minmax(260px,0.95fr)!important;" +
    "grid-template-rows:minmax(0,1fr)!important;height:calc(100dvh - 40px)!important;overflow:hidden!important}" +
    "html.is-native-app body:not(.player-theater) .player-column,body.layout-pc:not(.player-theater) .player-column,body.is-tv:not(.player-theater) .player-column{" +
    "display:flex!important;grid-column:3!important;order:unset!important;width:auto!important;height:100%!important}" +
    "html.is-native-app .categories-column,body.layout-pc .categories-column,body.is-tv .categories-column{" +
    "display:flex!important;flex-direction:column!important;grid-column:1!important;order:unset!important;" +
    "width:auto!important;height:100%!important;overflow:hidden!important}" +
    "html.is-native-app .channels-column,body.layout-pc .channels-column,body.is-tv .channels-column{" +
    "display:flex!important;flex-direction:column!important;grid-column:2!important;order:unset!important;" +
    "width:auto!important;height:100%!important;overflow:hidden!important}" +
    "html.is-native-app .categories-list,body.layout-pc .categories-list,body.is-tv .categories-list{" +
    "display:block!important;flex-direction:column!important;overflow-x:hidden!important;overflow-y:auto!important}" +
    "html.is-native-app .category-btn,body.layout-pc .category-btn,body.is-tv .category-btn{width:100%!important;flex:none!important;margin-bottom:4px!important}" +
    "html.is-native-app .channels-grid,body.layout-pc .channels-grid,body.is-tv .channels-grid,body.channels-as-grid .channels-grid{" +
    "display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:10px!important}" +
    "body.channels-as-grid .channel-item,html.is-native-app .channel-item{" +
    "min-height:168px!important;height:168px!important;max-height:168px!important;flex-direction:column!important}"
  );
}

function ensurePcShellStyle() {
  let st = document.getElementById("tvShellCritical");
  if (!st) {
    st = document.createElement("style");
    st.id = "tvShellCritical";
    document.head.appendChild(st);
  }
  st.textContent = pcShellCssText();
}

/** Asegura layout PC (3 columnas + cuadrícula) en tele/APK. */
function forceTvShell() {
  let flavor = "";
  try {
    const n = window.StreamBoxNative;
    flavor = (n && n.flavor) || "";
  } catch (e) {}
  const w = Math.max(window.innerWidth || 0, (window.screen && screen.width) || 0);
  const h = Math.max(window.innerHeight || 0, (window.screen && screen.height) || 0);
  const hwTv = hardwareLooksLikeTv();
  const phonePortraitMobile = flavor === "mobile" && !hwTv && w < 600 && h > w;
  const apk = isStreamBoxApk();
  if (phonePortraitMobile) return false;
  const tv =
    apk ||
    hwTv ||
    flavor === "tv" ||
    document.body.classList.contains("layout-pc") ||
    document.body.classList.contains("is-tv") ||
    document.documentElement.classList.contains("is-native-tv") ||
    rememberedDeviceKind() === "tv";
  if (!tv) return false;
  document.documentElement.classList.add("is-native-tv", "is-native-app", "login-landscape");
  document.body.classList.add("is-tv", "layout-pc", "channels-as-grid", "tv-channels-open");
  document.body.classList.remove("is-mobile", "use-settings-menu", "force-mobile-stack");
  try {
    document.documentElement.style.setProperty("--channel-cols", "4");
    localStorage.setItem("streambox_device_kind", "tv");
    localStorage.setItem("streambox_channel_view", "grid");
  } catch (e) {}
  try {
    ensurePcShellStyle();
  } catch (e) {}
  return true;
}

function applyTvChrome() {
  const tv = isTvChrome();
  const hideIds = ["displayBtn", "pipBtn", "airplayBtn", "castButton", "bufferSelect", "channelSearch", "sortBtn", "stopBtn", "goLiveBtn"];
  hideIds.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.tabIndex = tv ? -1 : 0;
  });
  const bufferLabel = document.querySelector(".buffer-control");
  if (bufferLabel) bufferLabel.setAttribute("aria-hidden", tv ? "true" : "false");
  const form = document.getElementById("loginForm");
  if (form) form.hidden = tv;
  getTvHeaderActions().forEach((btn) => {
    btn.tabIndex = 0;
  });
  document.querySelectorAll(".category-btn").forEach((btn) => {
    btn.tabIndex = tv ? -1 : 0;
  });
  if (video) {
    if (tv) video.removeAttribute("controls");
    else video.setAttribute("controls", "");
  }
  if (tv) document.body.classList.add("tv-channels-open");
}

function applySettingsButton() {
  const btn = document.getElementById("settingsBtn");
  if (!btn) return;
  btn.hidden = isTvLayout();
}

function showSettingsOverlay(show) {
  const overlay = document.getElementById("settingsOverlay");
  if (!overlay) return;
  overlay.hidden = !show;
  overlay.classList.toggle("is-open", !!show);
  overlay.setAttribute("aria-hidden", show ? "false" : "true");
  if (show) {
    const ui = document.getElementById("settingsUiSelect");
    if (ui) ui.value = localStorage.getItem(UI_KEY) || "normal";
    const buf = document.getElementById("settingsBufferSelect");
    const mainBuf = document.getElementById("bufferSelect");
    if (buf) buf.value = String(getBufferSeconds());
    if (mainBuf) mainBuf.value = String(getBufferSeconds());
    syncAudioBoostButton();
    const exp = document.getElementById("accountExpiryLabel");
    const dest = document.getElementById("settingsExpiry");
    if (dest) dest.textContent = (exp && exp.textContent) || "";
    if (dest && exp) dest.style.color = exp.style.color || "";
    fillSettingsListBox();
    refreshListDebug();
  }
}

function initSettingsPanel() {
  applySettingsButton();
  const openBtn = document.getElementById("settingsBtn");
  const closeBtn = document.getElementById("settingsCloseBtn");
  const overlay = document.getElementById("settingsOverlay");
  if (openBtn && !openBtn.dataset.bound) {
    openBtn.dataset.bound = "1";
    openBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      showSettingsOverlay(true);
    });
  }
  if (closeBtn) closeBtn.addEventListener("click", () => showSettingsOverlay(false));
  if (overlay) {
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) showSettingsOverlay(false);
    });
  }
  const ui = document.getElementById("settingsUiSelect");
  if (ui && !ui.dataset.bound) {
    ui.dataset.bound = "1";
    ui.addEventListener("change", () => {
      localStorage.setItem(UI_KEY, ui.value);
      applyUiMode();
      paintVirtualWindow(true);
    });
  }
  const buf = document.getElementById("settingsBufferSelect");
  if (buf && !buf.dataset.bound) {
    buf.dataset.bound = "1";
    buf.addEventListener("change", () => {
      const n = setBufferSeconds(buf.value);
      const mainBuf = document.getElementById("bufferSelect");
      if (mainBuf) mainBuf.value = String(n);
      showToast(n > 0 ? "Colchón de " + n + "s" : "Arranque rápido");
    });
  }
  const boost = document.getElementById("settingsBoostBtn");
  if (boost && !boost.dataset.bound) {
    boost.dataset.bound = "1";
    boost.addEventListener("click", (ev) => {
      ev.preventDefault();
      cycleAudioBoost();
    });
  }
  const refresh = document.getElementById("settingsRefreshBtn");
  if (refresh) {
    refresh.addEventListener("click", () => {
      showSettingsOverlay(false);
      const btn = document.getElementById("refreshBtn");
      if (btn) btn.click();
    });
  }
  const logout = document.getElementById("settingsLogoutBtn");
  if (logout) {
    logout.addEventListener("click", () => {
      showSettingsOverlay(false);
      doLogout();
    });
  }
  const clearBtn = document.getElementById("settingsClearListsBtn");
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = "1";
    clearBtn.addEventListener("click", () => {
      showSettingsOverlay(false);
      clearAllStoredLists({ goLogin: true });
    });
  }
  const debugBtn = document.getElementById("settingsDebugBtn");
  if (debugBtn && !debugBtn.dataset.bound) {
    debugBtn.dataset.bound = "1";
    debugBtn.addEventListener("click", () => {
      showSettingsOverlay(false);
      setDebugOpen(true);
    });
  }
}

function rememberLastList(payload) {
  if (!payload) return;
  try {
    localStorage.setItem(LAST_LIST_KEY, typeof payload === "string" ? payload : JSON.stringify(payload));
  } catch (e) {}
}

function peekLastList() {
  try {
    return JSON.parse(localStorage.getItem(LAST_LIST_KEY) || "null");
  } catch (e) {
    return null;
  }
}

function getLogoutAt() {
  try {
    return parseInt(sessionStorage.getItem(LOGOUT_AT_KEY) || "0", 10) || 0;
  } catch (e) {
    return 0;
  }
}

function assignmentIsStale(data) {
  const logoutAt = getLogoutAt();
  if (!logoutAt) return false;
  const ts = data && data.ts != null ? Number(data.ts) : 0;
  // Sin ts (ficheros antiguos) no bloqueamos: si no, la TV ve la lista y nunca entra.
  if (!ts) return false;
  return ts <= logoutAt;
}

function assignmentFingerprint(data) {
  if (!data) return "";
  const m3u = String(data.m3uUrl || "").trim();
  if (m3u) return "m3u:" + m3u;
  return (
    "xt:" +
    String(data.serverUrl || data.server || "").trim() +
    "|" +
    String(data.username || "").trim()
  );
}

function rememberIgnoredAssignment(data) {
  if (!data) return;
  const rec = {
    fp: assignmentFingerprint(data),
    ts: data.ts != null ? Number(data.ts) : Date.now(),
    at: Date.now(),
  };
  if (!rec.fp || rec.fp === "m3u:" || rec.fp === "xt:|") return;
  try {
    sessionStorage.setItem(IGNORE_ASSIGN_KEY, JSON.stringify(rec));
  } catch (e) {}
}

function hintFromCurrentList() {
  const last = peekLastList();
  const u = currentUser || last || {};
  return {
    m3uUrl: u.m3uUrl || "",
    serverUrl: u.server || u.serverUrl || "",
    username: u.username && u.username !== "Invitado M3U" ? u.username : "",
    ts: Date.now(),
  };
}

function assignmentShouldIgnore(data) {
  if (assignmentIsStale(data)) return true;
  try {
    const rec = JSON.parse(sessionStorage.getItem(IGNORE_ASSIGN_KEY) || "null");
    if (!rec || !rec.fp) return false;
    const fp = assignmentFingerprint(data);
    if (!fp || fp !== rec.fp) return false;
    const ts = data && data.ts != null ? Number(data.ts) : 0;
    if (ts && rec.ts && ts > rec.ts) return false;
    return true;
  } catch (e) {
    return false;
  }
}

async function wipeRemoteAssignment() {
  const deviceId = typeof getDeviceId === "function" ? getDeviceId() : "";
  if (!deviceId) return false;
  const url = "api_dispositivos.php?id=" + encodeURIComponent(deviceId) + "&action=clear&_=" + Date.now();
  try {
    let res = await fetch(url, { method: "POST", cache: "no-store" });
    let data = await res.json();
    if (!(data && (data.status === "esperando" || data.cleared))) {
      res = await fetch(url, { cache: "no-store" });
      data = await res.json();
    }
    if (data && (data.status === "esperando" || data.cleared)) {
      listLoadLog("borrar", "asignación remota borrada");
      return true;
    }
    listLoadLog("borrar", "el servidor no confirmó el borrado");
  } catch (e) {
    listLoadLog("borrar", "no se pudo borrar la asignación remota");
  }
  return false;
}

function lastHandledVaciarTs() {
  try {
    return parseInt(sessionStorage.getItem(VACIAR_TS_KEY) || "0", 10) || 0;
  } catch (e) {
    return 0;
  }
}

function markVaciarHandled(ts) {
  try {
    sessionStorage.setItem(VACIAR_TS_KEY, String(ts || Date.now()));
  } catch (e) {}
}

async function clearLocalListsKeepDeviceId() {
  loginCancelled = true;
  try {
    if (loginAbort) loginAbort.abort();
  } catch (e) {}
  remoteLoginBusy = false;
  showSpinner(false);
  savedLists = [];
  activeListId = null;
  persistSavedLists();
  try {
    localStorage.removeItem(SAVED_LISTS_KEY);
    localStorage.removeItem(ACTIVE_LIST_KEY);
    localStorage.removeItem(LAST_LIST_KEY);
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem("xtream_user");
  } catch (e) {}
  await wipeListDb();
  liveSession = false;
  logoutRequested = false;
  remoteLoginBusy = false;
  currentUser = null;
  sessionToken = null;
  channelsData = [];
  categoriesData = {};
  channelById = new Map();
  lastParseDebug = null;
  pendingListName = null;
  document.documentElement.classList.remove("has-session");
  stopPlayback();
  fillSettingsListBox();
  refreshListDebug();
  showDeviceId();
}

async function handleRemoteVaciar(data) {
  const ts = data && data.ts != null ? Number(data.ts) : Date.now();
  if (ts && ts === lastHandledVaciarTs()) return false;
  markVaciarHandled(ts);
  try {
    sessionStorage.setItem(LOGOUT_AT_KEY, String(Date.now()));
  } catch (e) {}
  stopRemotePolling();
  await clearLocalListsKeepDeviceId();
  setLoginStatus("Canales de este ID vaciados. El código se mantiene: envía la lista nueva desde el móvil.");
  showToast("Canales vaciados. ID sin cambios.");
  showScreen("login");
  startRemotePolling({ delayMs: 800, intervalMs: 2500 });
  return true;
}

let vaciarWatchTimer = null;
function startVaciarWatch() {
  if (vaciarWatchTimer) return;
  vaciarWatchTimer = setInterval(() => {
    checkRemoteVaciar();
  }, 5000);
  checkRemoteVaciar();
}

async function checkRemoteVaciar() {
  if (clearListsInProgress) return;
  const deviceId = typeof getDeviceId === "function" ? getDeviceId() : "";
  if (!deviceId) return;
  try {
    const res = await fetch("api_dispositivos.php?id=" + encodeURIComponent(deviceId) + "&_=" + Date.now(), {
      cache: "no-store",
    });
    const data = await res.json();
    if (data && data.status === "vaciar") await handleRemoteVaciar(data);
  } catch (e) {}
}

function setTvChannelsOpen(open) {
  if (!isTvLayout()) {
    document.body.classList.remove("tv-channels-open");
    return;
  }
  document.body.classList.add("tv-channels-open");
}

function focusTvCategoryColumn() {
  const categories = document.querySelectorAll(".category-btn");
  const activeIndex = Array.from(categories).findIndex((c) => c.classList.contains("active"));
  currentFocus.col = 0;
  currentFocus.row = activeIndex >= 0 ? activeIndex : 0;
  const active = document.activeElement;
  if (active && getTvHeaderActions().indexOf(active) >= 0) active.blur();
}

function focusTvHeader(index) {
  const actions = getTvHeaderActions();
  if (!actions.length) return;
  const i = Math.max(0, Math.min(actions.length - 1, index == null ? 0 : index));
  currentFocus.col = TV_HEADER_COL;
  currentFocus.row = i;
  const btn = actions[i];
  if (btn && typeof btn.focus === "function") {
    try {
      btn.focus({ preventScroll: true });
    } catch (e) {
      btn.focus();
    }
  }
}

function enterTvChannelsColumn() {
  flushCategorySelect({ keepFocus: true });
  currentFocus.col = 1;
  const playing = findVirtualIndexByChannelId(currentlyPlayingId);
  currentFocus.row = playing >= 0 ? playing : 0;
  ensureTvChannelVisible();
}

function ensureTvChannelVisible() {
  if (!channelsContainer || !virtualList.length) return;
  const cols = channelGridCols();
  const rowH = channelGridRowHeight();
  const view = Math.max(channelsContainer.clientHeight || 0, rowH);
  const gridRow = Math.floor(currentFocus.row / cols);
  const y = gridRow * rowH;
  if (y < channelsContainer.scrollTop) channelsContainer.scrollTop = y;
  else if (y + rowH > channelsContainer.scrollTop + view) channelsContainer.scrollTop = y + rowH - view;
  paintVirtualWindow();
}

// Prefijos de proveedor: solo se quitan en pantalla, no en datos ni búsqueda.
function displayName(str) {
  return String(str || "")
    .replace(/^ES:\s*/i, "")
    .replace(/^EU\|ES\s*/i, "");
}

function displayCategoryName(str) {
  return displayName(str).replace(/^ES\s+/i, "");
}

function extractQualityHint(name) {
  const n = String(name || "");
  if (/\b(4K|2160p|UHD)\b/i.test(n)) return "4K";
  if (/\b(1080p?|FHD|Full\s*HD)\b/i.test(n)) return "1080p";
  if (/\b(720p?|HD)\b/i.test(n)) return "720p";
  if (/\bSD\b/i.test(n)) return "SD";
  return "";
}

function splitCountryPrefix(name) {
  const raw = String(name || "").trim();
  let m = raw.match(/^(EU\|[A-Z]{2})\s+(.*)$/i);
  if (m) return { prefix: m[1].toUpperCase() + " ", rest: m[2] };
  m = raw.match(/^([A-Z]{2})\s*[:|\-]\s*(.*)$/i);
  if (m) return { prefix: m[1].toUpperCase() + ": ", rest: m[2] };
  return { prefix: "", rest: raw };
}

function stripQualityTokens(name) {
  const parts = splitCountryPrefix(name);
  const rest = parts.rest
    .replace(
      /\b(?:FULL\s*HD|FULLHD|FHD|1080P|1080|720P|720|480P|2160P|4K|UHD|HEVC|H\.?265|H265|50\s*FPS|60\s*FPS|50FPS|60FPS|HDR|HD|SD)\b/gi,
      " "
    )
    .replace(/[\[\](){}]/g, " ")
    .replace(/[-–—_|/.,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (parts.prefix + rest).replace(/\s+/g, " ").trim();
}

function qualityChipLabel(name) {
  const n = String(name || "");
  if (/\b(4K|2160P?|UHD)\b/i.test(n)) return "4K";
  if (/\b(FHD|FULLHD|FULL\s*HD|1080P?)\b/i.test(n)) return "FHD";
  if (/\b(720P?|HD)\b/i.test(n)) return "HD";
  if (/\b(SD|480P)\b/i.test(n)) return "SD";
  return "";
}

function extraChipLabel(name) {
  const n = String(name || "");
  if (/\b(HEVC|H\.?265|H265)\b/i.test(n)) return "HEVC";
  if (/\bHDR\b/i.test(n)) return "HDR";
  if (/\b60(?:\s*FPS|FPS)\b/i.test(n)) return "60";
  if (/\b50(?:\s*FPS|FPS)\b/i.test(n)) return "50";
  return "";
}

function qualityRank(name) {
  const q = qualityChipLabel(name);
  if (q === "4K") return 40;
  if (q === "FHD") return 30;
  if (q === "HD") return 20;
  if (q === "SD") return 10;
  if (extraChipLabel(name) === "HEVC") return 8;
  if (extraChipLabel(name)) return 5;
  return 0;
}

function compareVariantQuality(a, b) {
  const d = qualityRank(b.name) - qualityRank(a.name);
  if (d) return d;
  return (a.chno || 0) - (b.chno || 0);
}

function variantChipLabels(variants) {
  const parts = variants.map((v) => ({
    q: qualityChipLabel(v.name),
    extra: extraChipLabel(v.name),
  }));
  const bases = parts.map((p) => p.q || p.extra || "STD");
  const counts = {};
  bases.forEach((b) => {
    counts[b] = (counts[b] || 0) + 1;
  });
  return parts.map((p, i) => {
    const base = bases[i];
    if (counts[base] > 1 && p.extra && p.extra !== base) return p.extra;
    return base;
  });
}

function channelGroupKey(ch) {
  return String((ch && ch.category) || "") + "||" + stripQualityTokens((ch && ch.name) || "").toLowerCase();
}

function channelGroupTitle(name) {
  return stripQualityTokens(name);
}

function readGroupQualityMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUP_Q_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch (e) {
    return {};
  }
}

function rememberGroupQuality(groupKey, channelId) {
  if (!groupKey || channelId == null || channelId === "") return;
  const map = readGroupQualityMap();
  map[groupKey] = String(channelId);
  try {
    localStorage.setItem(GROUP_Q_KEY, JSON.stringify(map));
  } catch (e) {}
}

function highestQualityVariant(variants) {
  const list = variants && variants.length ? variants : [];
  if (!list.length) return null;
  return list.slice().sort(compareVariantQuality)[0];
}

function preferredGroupChannel(groupKey, variants) {
  const list = variants && variants.length ? variants : [];
  if (!list.length) return null;
  if (groupKey) {
    const saved = readGroupQualityMap()[groupKey];
    if (saved) {
      const found = list.find((v) => String(v.id) === String(saved));
      if (found) return found;
    }
  }
  return highestQualityVariant(list);
}

function groupLogoChannel(variants) {
  const withLogo = (variants || []).filter((v) => v && v.logo);
  if (withLogo.length) return withLogo.slice().sort(compareVariantQuality)[0];
  return highestQualityVariant(variants);
}

function makeGridGroup(key, variants) {
  const ordered = variants.slice().sort(compareVariantQuality);
  const playable = preferredGroupChannel(key, ordered);
  const logoCh = groupLogoChannel(ordered);
  return {
    id: playable.id,
    name: playable.name,
    url: playable.url,
    category: playable.category,
    tvgId: playable.tvgId,
    logo: (logoCh && logoCh.logo) || playable.logo || "",
    chno: variants[0].chno || playable.chno,
    listId: playable.listId,
    listName: playable.listName,
    qualityHint: extractQualityHint(playable.name),
    groupKey: key,
    groupTitle: channelGroupTitle(variants[0].name),
    variants: ordered,
  };
}

function groupChannelsForGrid(channels) {
  const map = new Map();
  const order = [];
  (channels || []).forEach((ch) => {
    const key = channelGroupKey(ch);
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key).push(ch);
  });
  return order.map((key) => makeGridGroup(key, map.get(key)));
}

function itemContainsChannel(item, channelId) {
  if (!item || channelId == null || channelId === "") return false;
  const id = String(channelId);
  if (item.variants && item.variants.length) {
    return item.variants.some((v) => String(v.id) === id);
  }
  return String(item.id) === id;
}

function virtualRowId(item) {
  return (item && (item.groupKey || item.id)) || "";
}

function findVirtualIndexByChannelId(channelId) {
  return virtualList.findIndex((item) => itemContainsChannel(item, channelId));
}

function findChannelRowEl(channelOrId) {
  if (!channelsContainer) return null;
  const id = channelOrId && typeof channelOrId === "object" ? channelOrId.id : channelOrId;
  if (id == null || id === "") return null;
  const sid = String(id);
  const items = channelsContainer.querySelectorAll(".channel-item");
  for (let i = 0; i < items.length; i++) {
    const el = items[i];
    if (el.dataset.id === sid) return el;
    const ids = (el.dataset.variantIds || "").split(" ");
    if (ids.indexOf(sid) >= 0) return el;
  }
  return null;
}

function rowPlaysChannel(el, channelId) {
  if (!el) return false;
  const id = String(channelId);
  if (el.dataset.id === id) return true;
  return (el.dataset.variantIds || "").split(" ").indexOf(id) >= 0;
}

function resolvePlayable(item) {
  if (!item) return null;
  if (item.variants && item.variants.length) {
    return preferredGroupChannel(item.groupKey, item.variants);
  }
  return item;
}

function expandHitsToGroups(hits) {
  if (!hits.length) return hits;
  const keys = {};
  hits.forEach((ch) => {
    keys[channelGroupKey(ch)] = true;
  });
  return channelsData.filter((ch) => keys[channelGroupKey(ch)]);
}

function getBufferSeconds() {
  const raw = localStorage.getItem(BUFFER_KEY);
  const n = parseInt(raw == null ? String(DEFAULT_BUFFER_SECONDS) : raw, 10);
  if (isNaN(n) || n < 0) return DEFAULT_BUFFER_SECONDS;
  return Math.min(90, n);
}

function setBufferSeconds(value) {
  const n = Math.min(90, Math.max(0, parseInt(value, 10) || 0));
  localStorage.setItem(BUFFER_KEY, String(n));
  return n;
}

function getEngineBufferSeconds() {
  return Math.max(getBufferSeconds(), 10);
}

function getLiveMaxBufferLength() {
  return Math.max(HLS_MAX_BUFFER_LENGTH, getBufferSeconds());
}

const AUDIO_BOOST_STEPS = [1, 1.25, 1.5, 2, 3];
let audioBoostCtx = null;
let audioBoostGain = null;
let audioBoostSource = null;
let audioBoostFailed = false;
let softVolume = 1;

function getAudioBoost() {
  try {
    const n = parseFloat(localStorage.getItem(AUDIO_BOOST_KEY));
    if (!isNaN(n) && n >= 1) return Math.min(3, n);
  } catch (e) {}
  return 1;
}

function audioBoostLabel(boost) {
  return Math.round((boost || 1) * 100) + "%";
}

function syncAudioBoostButton() {
  const boost = getAudioBoost();
  const label = audioBoostLabel(boost);
  const title =
    boost > 1
      ? "Volumen extra " + label + " (por encima del máximo del aparato)"
      : "Volumen extra: pulsa para subir por encima del 100%";
  ["audioBoostBtn", "settingsBoostBtn"].forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.textContent = label;
    btn.classList.toggle("is-boosted", boost > 1);
    btn.title = title;
    btn.setAttribute("aria-label", title);
  });
}

function applySoftVolume(value) {
  softVolume = Math.min(1, Math.max(0, Number(value) || 0));
  if (video) {
    try {
      video.volume = softVolume;
      video.muted = softVolume <= 0.001;
    } catch (e) {}
  }
  if (audioBoostGain && audioBoostGain.gain) {
    audioBoostGain.gain.value = Math.max(0.001, softVolume) * getAudioBoost();
  }
  const plugin = nativePlayerPlugin();
  if (plugin && typeof plugin.setVolume === "function") {
    plugin.setVolume({ volume: softVolume }).catch(() => {});
  }
  return softVolume;
}

function ensureAudioBoostGraph() {
  if (audioBoostGain) return audioBoostGain;
  if (audioBoostFailed || !video) return null;
  if (prefersNativeHls() && !nativePlayerPlugin()) {
    audioBoostFailed = true;
    return null;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) {
    audioBoostFailed = true;
    return null;
  }
  try {
    audioBoostCtx = audioBoostCtx || new AC();
    audioBoostSource = audioBoostCtx.createMediaElementSource(video);
    audioBoostGain = audioBoostCtx.createGain();
    const comp = audioBoostCtx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    audioBoostSource.connect(audioBoostGain);
    audioBoostGain.connect(comp);
    comp.connect(audioBoostCtx.destination);
    audioBoostGain.gain.value = Math.max(0.001, softVolume) * getAudioBoost();
  } catch (e) {
    audioBoostFailed = true;
    audioBoostGain = null;
    return null;
  }
  return audioBoostGain;
}

function applyAudioBoost(value, opts) {
  const boost = Math.min(3, Math.max(1, Number(value) || 1));
  try {
    localStorage.setItem(AUDIO_BOOST_KEY, String(boost));
  } catch (e) {}
  const graph = boost > 1 || nativePlayerPlugin() ? ensureAudioBoostGraph() : audioBoostGain;
  if (graph && graph.gain) graph.gain.value = Math.max(0.001, softVolume) * boost;
  if (audioBoostCtx && audioBoostCtx.state === "suspended") {
    audioBoostCtx.resume().catch(() => {});
  }
  applySoftVolume(softVolume);
  const plugin = nativePlayerPlugin();
  if (plugin && typeof plugin.setVolumeBoost === "function") {
    plugin.setVolumeBoost({ audioBoost: boost }).catch(() => {});
  }
  syncAudioBoostButton();
  if (!(opts && opts.silent)) {
    if (boost > 1 && !graph && !plugin && document.body.classList.contains("is-ios")) {
      showToast("En iPhone usa los botones de volumen del aparato");
    } else {
      showToast(boost > 1 ? "Volumen " + audioBoostLabel(boost) : "Volumen normal (100%)");
    }
  }
  return boost;
}

function cycleAudioBoost() {
  const cur = getAudioBoost();
  let idx = AUDIO_BOOST_STEPS.findIndex((s) => Math.abs(s - cur) < 0.01);
  if (idx < 0) idx = 0;
  const next = AUDIO_BOOST_STEPS[(idx + 1) % AUDIO_BOOST_STEPS.length];
  return applyAudioBoost(next);
}

function initAudioBoost() {
  syncAudioBoostButton();
  const btn = document.getElementById("audioBoostBtn");
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = "1";
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      cycleAudioBoost();
    });
  }
}

function dnsXdpEnabled() {
  try {
    return localStorage.getItem(DNS_XDP_KEY) === "1";
  } catch (e) {
    return false;
  }
}

function setDnsXdpEnabled(on) {
  try {
    localStorage.setItem(DNS_XDP_KEY, on ? "1" : "0");
  } catch (e) {}
  syncDnsPrefButtons();
}

function syncDnsPrefButtons() {
  const on = dnsXdpEnabled();
  const xdpBtn = document.getElementById("dnsXdpBtn");
  if (xdpBtn) {
    xdpBtn.classList.toggle("is-on", on);
    xdpBtn.textContent = on ? "DNS xdp.es anotado" : "Usar DNS xdp.es";
  }
}

function dnsGuideRequested() {
  try {
    const v = String(new URLSearchParams(window.location.search || "").get("dnsguide") || "").toLowerCase();
    return v === "1" || v === "true" || v === "yes";
  } catch (e) {
    return false;
  }
}

function dnsReachStats(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const total = list.length;
  const ok = list.filter((r) => r.reachable === true).length;
  return { ok, total, bad: total > 0 && ok < total, good: total > 0 && ok === total };
}

function isDnsOverlayOpen() {
  const overlay = document.getElementById("dnsOverlay");
  return !!(overlay && !overlay.hidden && overlay.classList.contains("is-open"));
}

function dnsOverlayButtons() {
  return Array.from(document.querySelectorAll("#dnsOverlay button")).filter((b) => b && !b.hidden && !b.disabled);
}

function handleDnsOverlayKeys(e) {
  const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  if (!arrows.includes(e.key) && !isConfirmKey(e)) return;
  e.preventDefault();
  const btns = dnsOverlayButtons();
  if (!btns.length) return;
  const i = btns.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowRight") {
    btns[i < 0 ? 0 : Math.min(btns.length - 1, i + 1)].focus();
    return;
  }
  if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
    btns[i < 0 ? 0 : Math.max(0, i - 1)].focus();
    return;
  }
  if (isConfirmKey(e) && i >= 0) btns[i].click();
}

function showDnsOverlay(show) {
  const overlay = document.getElementById("dnsOverlay");
  if (!overlay) return;
  if (show) {
    overlay.hidden = false;
    overlay.classList.add("is-open");
    overlay.setAttribute("aria-hidden", "false");
    syncDnsPrefButtons();
    const checkBtn = document.getElementById("dnsCheckBtn");
    if (checkBtn) {
      try {
        checkBtn.focus({ preventScroll: true });
      } catch (e) {
        checkBtn.focus();
      }
    }
  } else {
    overlay.classList.remove("is-open");
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
  }
}

function canOpenAndroidSettings() {
  return /Android/i.test(navigator.userAgent || "") && !isTvLayout();
}

async function openDeviceNetworkSettings() {
  try {
    const cap = window.Capacitor;
    const plugin = cap && cap.Plugins && cap.Plugins.StreamBox;
    if (plugin && typeof plugin.openNetworkSettings === "function") {
      await plugin.openNetworkSettings();
      return true;
    }
  } catch (e) {}
  if (canOpenAndroidSettings()) {
    try {
      window.location.href = "intent:#Intent;action=android.settings.WIFI_SETTINGS;end";
      return true;
    } catch (e) {}
  }
  return false;
}

function renderDnsDomains(rows) {
  const ul = document.getElementById("dnsDomainList");
  if (!ul) return;
  ul.innerHTML = "";
  (rows || []).forEach((row) => {
    const li = document.createElement("li");
    const blocked = !!row.blocked;
    const reach = row.reachable;
    li.className = "dns-domain-item" + (blocked ? " is-block" : reach === true ? " is-ok" : "");
    const name = document.createElement("strong");
    name.textContent = row.domain || "";
    const meta = document.createElement("span");
    const bits = [];
    if (blocked) bits.push("bloqueado");
    else if (row.resolved === false) bits.push("no resuelve");
    else bits.push("no listado");
    if (reach === true) bits.push("llega desde aquí");
    else if (reach === false) bits.push("no llega desde aquí");
    if (row.xdp_ips && row.xdp_ips.length) bits.push("xdp " + row.xdp_ips[0]);
    meta.textContent = bits.join(" · ");
    li.appendChild(name);
    li.appendChild(meta);
    ul.appendChild(li);
  });
}

async function probeDnsUrl(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    await fetch(url, {
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      signal: ctrl.signal,
    });
    return true;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function probeDnsDomain(domain) {
  const host = String(domain || "").trim();
  if (!host) return false;
  const hits = await Promise.all([
    probeDnsUrl("http://" + host + ":80/"),
    probeDnsUrl("http://" + host + "/"),
    probeDnsUrl("https://" + host + "/"),
  ]);
  return hits.some(Boolean);
}

let dnsCheckBusy = false;
let lastDnsRows = [];

function fillDnsGuidePanel(rows, err) {
  if (!isDnsOverlayOpen()) return;
  const badge = document.getElementById("dnsFutbolBadge");
  const lead = document.getElementById("dnsStatusLead");
  if (err) {
    if (badge) {
      badge.className = "dns-badge is-block";
      badge.textContent = "No se pudo comprobar: " + (err.message || "error");
    }
    return;
  }
  const stats = dnsReachStats(rows);
  if (badge) {
    badge.className = "dns-badge " + (stats.bad ? "is-block" : "is-ok");
    badge.textContent = stats.total
      ? stats.ok + " de " + stats.total + " llegan desde este aparato"
      : "No hay dominios en la lista";
  }
  if (lead) {
    lead.textContent = stats.bad
      ? "Si no llegan, pon DNS privado dns.xdp.es y vuelve a comprobar."
      : "Los dominios de la lista llegan desde este aparato.";
  }
  renderDnsDomains(rows);
}

async function runDnsCheck(opts) {
  const force = !(opts && opts.force === false);
  const toast = !!(opts && opts.toast);
  const checkBtn = document.getElementById("dnsCheckBtn");
  if (dnsCheckBusy) return lastDnsRows;
  dnsCheckBusy = true;
  if (checkBtn) checkBtn.disabled = true;
  const prev = dnsReachStats(lastDnsRows);
  try {
    const res = await fetch(force ? "bloqueo_api.php?force=1" : "bloqueo_api.php", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (!data || !data.ok) throw new Error((data && data.error) || "respuesta no válida");
    const rows = Array.isArray(data.domains) ? data.domains.slice() : [];
    await Promise.all(
      rows.map(async (row) => {
        row.reachable = await probeDnsDomain(row.domain);
      })
    );
    lastDnsRows = rows;
    fillDnsGuidePanel(rows);
    if (toast) {
      const stats = dnsReachStats(rows);
      if (!stats.total) showToast("No hay dominios que comprobar");
      else if (stats.bad && prev.bad) showToast("Sigue sin resolver. Pon DNS privado dns.xdp.es");
      else showToast("Comprobado: " + stats.ok + " de " + stats.total + " llegan");
    }
  } catch (e) {
    if (toast) showToast("No se pudo comprobar el DNS");
    fillDnsGuidePanel(lastDnsRows, e);
  } finally {
    dnsCheckBusy = false;
    if (checkBtn) checkBtn.disabled = false;
  }
  return lastDnsRows;
}

function initDnsPanel() {
  syncDnsPrefButtons();
  const settingsBtn = document.getElementById("dnsSettingsBtn");
  if (settingsBtn) settingsBtn.hidden = !canOpenAndroidSettings();
  const closeBtn = document.getElementById("dnsCloseBtn");
  if (closeBtn) closeBtn.addEventListener("click", () => showDnsOverlay(false));
  const overlay = document.getElementById("dnsOverlay");
  if (overlay) {
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) showDnsOverlay(false);
    });
  }
  const copyBtn = document.getElementById("dnsCopyBtn");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText("dns.xdp.es");
        showToast("Copiado: dns.xdp.es");
      } catch (e) {
        showToast("Copia a mano: dns.xdp.es");
      }
    });
  }
  if (settingsBtn) {
    settingsBtn.addEventListener("click", async () => {
      setDnsXdpEnabled(true);
      await openDeviceNetworkSettings();
      showToast("Pon DNS privado: dns.xdp.es");
    });
  }
  const xdpBtn = document.getElementById("dnsXdpBtn");
  if (xdpBtn) {
    xdpBtn.addEventListener("click", async () => {
      setDnsXdpEnabled(true);
      await openDeviceNetworkSettings();
      showToast("Pon DNS privado: dns.xdp.es");
    });
  }
  const checkBtn = document.getElementById("dnsCheckBtn");
  if (checkBtn) checkBtn.addEventListener("click", () => runDnsCheck({ force: true, toast: true }));
  const debugGuideBtn = document.getElementById("debugDnsGuideBtn");
  if (debugGuideBtn) {
    debugGuideBtn.addEventListener("click", () => {
      showDnsOverlay(true);
      fillDnsGuidePanel(lastDnsRows);
      if (!dnsCheckBusy) runDnsCheck({ force: false });
    });
  }
  if (dnsGuideRequested()) {
    showDnsOverlay(true);
    fillDnsGuidePanel(lastDnsRows);
    runDnsCheck({ force: false });
  }
}

function stopPlayback(opts) {
  // Vaciar el <video> dispara un evento de error propio; sin esta marca el
  // reconector lo confundiría con una caída del stream.
  teardownInProgress = true;
  prebufferActive = false;
  stallRefillActive = false;
  holdIgnorePlay = false;
  clearPrebuffer();
  clearTimeout(teardownTimer);
  teardownTimer = setTimeout(() => {
    teardownInProgress = false;
  }, 400);

  if (!(opts && opts.keepNative)) nativePlayerStop();

  try {
    if (hls) {
      hls.stopLoad();
      hls.detachMedia();
      hls.destroy();
    }
  } catch (e) {}
  hls = null;

  try {
    if (mpegtsPlayer) {
      mpegtsPlayer.pause();
      mpegtsPlayer.unload();
      mpegtsPlayer.detachMediaElement();
      mpegtsPlayer.destroy();
    }
  } catch (e) {}
  mpegtsPlayer = null;

  if (!video) return;
  try {
    video.pause();
  } catch (e) {}
  video.removeAttribute("src");
  video.removeAttribute("data-active-url");
  try {
    video.srcObject = null;
  } catch (e) {}
  try {
    video.load();
  } catch (e) {}
}

function showToast(message, ms) {
  const el = document.getElementById("appToast");
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  el.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.classList.remove("show");
    el.hidden = true;
  }, ms || 3200);
}

function showScreen(name) {
  const stayOnMain =
    name === "login" &&
    !logoutRequested &&
    liveSession &&
    (channelsData.length > 0 || !!(currentUser && (currentUser.m3uUrl || currentUser.username))) &&
    (isTvLayout() || isNativeApp() || nativeTvFlag() === true);
  if (stayOnMain) return;

  const login = document.getElementById("loginScreen");
  const main = document.getElementById("mainScreen");
  const showLogin = name === "login";
  if (login) {
    login.classList.toggle("active", showLogin);
    login.style.display = showLogin ? "flex" : "none";
  }
  if (main) {
    main.classList.toggle("active", !showLogin);
    main.style.display = showLogin ? "none" : "flex";
  }
  if (showLogin) initTvLoginFocus();
}

/********** INTRO **********/
const SPLASH_MS = 4200;

function canAutoLoginFromCache() {
  try {
    const saved = JSON.parse(localStorage.getItem("xtream_user") || "null");
    return !!(saved && ((saved.pwEnc && saved.pwIv) || (saved.username && saved.password) || saved.m3uUrl));
  } catch (e) {
    return false;
  }
}

const VAULT_KEY = "streambox_vk";
const SESSION_KEY = "xtream_user";
const UI_KEY = "streambox_ui";
const ENGINE_KEY = "streambox_native_engine";
const signCache = new Map();
let playGen = 0;
let virtualList = [];
let sourceChannelList = [];
let virtualRange = { start: -1, end: -1, cols: 0 };

function bytesToB64(bytes) {
  const arr = new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

function b64ToBytes(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function vaultKey() {
  if (!window.crypto || !crypto.subtle) return null;
  let raw = localStorage.getItem(VAULT_KEY);
  if (!raw) {
    raw = bytesToB64(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(VAULT_KEY, raw);
  }
  return crypto.subtle.importKey("raw", b64ToBytes(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function sealSecret(plain) {
  if (!plain) return {};
  const key = await vaultKey();
  if (!key) return { password: plain };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, new TextEncoder().encode(plain));
  return { pwEnc: bytesToB64(ct), pwIv: bytesToB64(iv) };
}

async function openSecret(saved) {
  if (!saved) return "";
  if (saved.password) return saved.password;
  if (!saved.pwEnc || !saved.pwIv) return "";
  try {
    const key = await vaultKey();
    if (!key) return "";
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(saved.pwIv) },
      key,
      b64ToBytes(saved.pwEnc)
    );
    return new TextDecoder().decode(pt);
  } catch (e) {
    return "";
  }
}

async function saveSession(user) {
  if (!user) return;
  const copy = {
    username: user.username,
    server: user.server,
    isM3U: !!user.isM3U,
    m3uUrl: user.m3uUrl || "",
    listKey: listCacheKey(user),
  };
  if (!user.isM3U && user.password) {
    const sealed = await sealSecret(user.password);
    if (sealed.password) copy.password = sealed.password;
    else {
      copy.pwEnc = sealed.pwEnc;
      copy.pwIv = sealed.pwIv;
    }
  }
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(copy));
    rememberLastList(copy);
  } catch (e) {}
}

async function loadSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!saved) return null;
    if (!saved.isM3U) saved.password = await openSecret(saved);
    return saved;
  } catch (e) {
    return null;
  }
}

function listCacheKey(user) {
  if (!user) return "";
  if (user.isM3U) return "m3u:" + (user.m3uUrl || "");
  return "xt:" + (user.server || "") + ":" + (user.username || "");
}

function withTimeout(promise, ms, fallback) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([
    Promise.resolve(promise).then(
      (v) => {
        clearTimeout(timer);
        return v;
      },
      () => {
        clearTimeout(timer);
        return fallback;
      }
    ),
    timeout,
  ]);
}

function openListDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("no"));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("idb-timeout"));
    }, 1200);
    try {
      const req = indexedDB.open("streambox-lists", 1);
      req.onupgradeneeded = () => {
        try {
          if (!req.result.objectStoreNames.contains("lists")) req.result.createObjectStore("lists");
        } catch (e) {}
      };
      req.onsuccess = () => {
        if (settled) {
          try {
            req.result.close();
          } catch (e) {}
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(req.result);
      };
      req.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(req.error || new Error("idb"));
      };
      req.onblocked = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error("idb-blocked"));
      };
    } catch (e) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    }
  });
}

async function writeListCache(user, text) {
  try {
    const db = await openListDb();
    await withTimeout(
      new Promise((resolve, reject) => {
        const tx = db.transaction("lists", "readwrite");
        tx.objectStore("lists").put({ text: text, at: Date.now() }, listCacheKey(user));
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      }),
      1500,
      null
    );
    try {
      db.close();
    } catch (e) {}
  } catch (e) {}
}

async function readListCache(user) {
  try {
    const db = await openListDb();
    const row = await withTimeout(
      new Promise((resolve, reject) => {
        const tx = db.transaction("lists", "readonly");
        const req = tx.objectStore("lists").get(listCacheKey(user));
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      }),
      1200,
      null
    );
    try {
      db.close();
    } catch (e) {}
    if (!row || !row.text) return null;
    if (Date.now() - row.at > 7 * 24 * 3600 * 1000) return null;
    return row.text;
  } catch (e) {
    return null;
  }
}

function loadSavedListsRegistry() {
  try {
    const raw = localStorage.getItem(SAVED_LISTS_KEY);
    savedLists = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(savedLists)) savedLists = [];
  } catch (e) {
    savedLists = [];
  }
  try {
    activeListId = localStorage.getItem(ACTIVE_LIST_KEY) || null;
  } catch (e) {
    activeListId = null;
  }
}

function persistSavedLists() {
  try {
    localStorage.setItem(SAVED_LISTS_KEY, JSON.stringify(savedLists));
  } catch (e) {}
}

function activeListLabel() {
  if (activeListId === ALL_LISTS_ID) return "Todas las listas";
  const entry = savedLists.find((l) => l.id === activeListId);
  if (entry && entry.name) return entry.name;
  if (currentUser && currentUser.m3uUrl) {
    try {
      return new URL(currentUser.m3uUrl).hostname.replace(/^www\./, "");
    } catch (e) {
      return "Lista M3U";
    }
  }
  if (currentUser && currentUser.username && currentUser.username !== "Invitado M3U") return currentUser.username;
  return savedLists.length ? "Lista guardada (sin activar)" : "Ninguna";
}

function listLoadLog(step, detail) {
  const line = new Date().toLocaleTimeString() + " · " + step + (detail ? " · " + detail : "");
  listLoadEvents.unshift(line);
  if (listLoadEvents.length > 50) listLoadEvents.length = 50;
  refreshListDebug();
}

function formatListDebug() {
  const last = peekLastList();
  const parse = lastParseDebug || {};
  const lastHint = last
    ? last.isM3U
      ? "m3u " + (last.m3uUrl || "")
      : "xtream " + (last.username || "") + " @ " + (last.server || "")
    : "ninguna";
  return [
    "dispositivo: " + (typeof getDeviceId === "function" ? getDeviceId() : "-"),
    "sesión viva: " + (liveSession ? "sí" : "no") + " · carga: " + (remoteLoginBusy ? "en curso" : "idle"),
    "canales en pantalla: " + channelsData.length,
    "lista activa: " + activeListLabel() + (activeListId ? " [" + activeListId + "]" : ""),
    "listas guardadas: " +
      savedLists.length +
      (savedLists.length ? " → " + savedLists.map((l) => l.name || l.id).join(" | ") : ""),
    "sesión local: " +
      (currentUser ? (currentUser.isM3U ? "m3u " + (currentUser.m3uUrl || "") : currentUser.username || "-") : "ninguna"),
    "última recordada: " + lastHint,
    "último parse: " +
      (parse.parsed || 0) +
      " canales · " +
      (parse.bytes || 0) +
      " bytes · " +
      (parse.extinf || 0) +
      " EXTINF · " +
      (parse.skipped || 0) +
      " sin URL",
    "poll QR: " + (pollingInterval ? "activo" : "parado"),
    "-- eventos --",
    listLoadEvents.length ? listLoadEvents.join("\n") : "(aún no hay eventos de carga)",
  ].join("\n");
}

function refreshListDebug() {
  if (!isStreamBoxDebug()) return;
  const text = formatListDebug();
  document.querySelectorAll("[data-list-debug]").forEach((el) => {
    el.textContent = text;
  });
}

function fillSettingsListBox() {
  const active = document.getElementById("settingsActiveList");
  if (active) active.textContent = activeListLabel() + (channelsData.length ? " · " + channelsData.length + " canales" : "");
  const header = document.getElementById("headerListName");
  if (header) {
    header.textContent = channelsData.length ? activeListLabel() : "";
    header.title = header.textContent;
  }
  const ul = document.getElementById("settingsSavedLists");
  if (!ul) return;
  ul.innerHTML = "";
  if (!savedLists.length) {
    const li = document.createElement("li");
    li.textContent = "No hay listas guardadas en este aparato";
    ul.appendChild(li);
    return;
  }
  savedLists.forEach((entry) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = (entry.name || "Lista") + (entry.id === activeListId ? " (activa)" : "");
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "Quitar";
    del.addEventListener("click", () => {
      removeSavedList(entry.id);
      fillSettingsListBox();
      refreshListDebug();
      listLoadLog("quitar lista", entry.name || entry.id);
      if (activeListId === entry.id || !savedLists.some((l) => l.id === activeListId)) {
        if (savedLists[0]) switchToList(savedLists[0].id);
        else clearAllStoredLists({ goLogin: true });
      }
    });
    li.appendChild(name);
    li.appendChild(del);
    ul.appendChild(li);
  });
}

async function wipeListDb() {
  try {
    const db = await openListDb();
    await withTimeout(
      new Promise((resolve, reject) => {
        const tx = db.transaction("lists", "readwrite");
        tx.objectStore("lists").clear();
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      }),
      1500,
      null
    );
    try {
      db.close();
    } catch (e) {}
  } catch (e) {}
  try {
    if (window.indexedDB) indexedDB.deleteDatabase("streambox-lists");
  } catch (e) {}
}

async function clearAllStoredLists(opts) {
  listLoadLog("borrar", "limpiando listas de este Device ID");
  clearListsInProgress = true;
  const ignored = hintFromCurrentList();
  rememberIgnoredAssignment(ignored);
  try {
    sessionStorage.setItem(LOGOUT_AT_KEY, String(Date.now()));
  } catch (e) {}
  stopRemotePolling();
  loginCancelled = true;
  try {
    if (loginAbort) loginAbort.abort();
  } catch (e) {}
  remoteLoginBusy = false;
  showSpinner(false);
  try {
    await wipeRemoteAssignment();
    savedLists = [];
    activeListId = null;
    persistSavedLists();
    try {
      localStorage.removeItem(SAVED_LISTS_KEY);
      localStorage.removeItem(ACTIVE_LIST_KEY);
      localStorage.removeItem(LAST_LIST_KEY);
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem("xtream_user");
    } catch (e) {}
    await wipeListDb();
    liveSession = false;
    logoutRequested = false;
    remoteLoginBusy = false;
    currentUser = null;
    sessionToken = null;
    channelsData = [];
    categoriesData = {};
    channelById = new Map();
    lastParseDebug = null;
    pendingListName = null;
    document.documentElement.classList.remove("has-session");
    stopPlayback();
    fillSettingsListBox();
    refreshListDebug();
    setLoginStatus("Listas anteriores borradas. Escribe Xtream/M3U o envía una lista nueva con el QR.");
    showToast("Listas anteriores borradas");
    if (opts && opts.goLogin) {
      showScreen("login");
      startRemotePolling({ delayMs: 8000, intervalMs: 4000 });
    }
  } finally {
    clearListsInProgress = false;
  }
}

function setActiveListId(id) {
  activeListId = id || null;
  try {
    if (activeListId) localStorage.setItem(ACTIVE_LIST_KEY, activeListId);
    else localStorage.removeItem(ACTIVE_LIST_KEY);
  } catch (e) {}
}

function defaultListName(user, fromUpload) {
  if (fromUpload && String(fromUpload).trim()) return String(fromUpload).trim();
  if (user && user.isM3U && user.m3uUrl) {
    try {
      return new URL(user.m3uUrl).hostname.replace(/^www\./, "");
    } catch (e) {}
    return "Lista M3U";
  }
  if (user && user.username && user.username !== "Invitado M3U") return user.username;
  return "Mi lista";
}

function currentListMeta(prefixId) {
  if (activeListId === ALL_LISTS_ID) return { listId: "", listName: "", prefixId: false };
  const entry = savedLists.find((l) => l.id === activeListId);
  if (entry) return { listId: entry.id, listName: entry.name, prefixId: !!prefixId };
  if (pendingListName) return { listId: activeListId || "", listName: pendingListName, prefixId: !!prefixId };
  return { listId: activeListId || "", listName: "", prefixId: !!prefixId };
}

function tagChannelsWithList(entry) {
  if (!entry) return;
  const apply = (ch) => {
    if (!ch) return;
    ch.listId = entry.id;
    ch.listName = entry.name;
  };
  channelsData.forEach(apply);
  channelById.forEach(apply);
  Object.keys(categoriesData).forEach((cat) => categoriesData[cat].forEach(apply));
}

async function listEntryToUser(entry) {
  const user = {
    username: entry.username || "",
    server: entry.server || "",
    isM3U: !!entry.isM3U,
    m3uUrl: entry.m3uUrl || "",
    listKey: entry.listKey || listCacheKey(entry),
  };
  if (!entry.isM3U) user.password = entry.password || (await openSecret(entry));
  return user;
}

async function upsertSavedList(user, name) {
  if (!user) return null;
  const listKey = listCacheKey(user);
  let entry = savedLists.find((l) => l.listKey === listKey);
  if (entry) {
    if (name) entry.name = String(name).trim() || entry.name;
    entry.username = user.username || entry.username;
    entry.server = user.server || entry.server;
    entry.m3uUrl = user.m3uUrl || entry.m3uUrl;
    entry.isM3U = !!user.isM3U;
    entry.updatedAt = Date.now();
  } else {
    entry = {
      id: "list_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: (name && String(name).trim()) || defaultListName(user),
      listKey: listKey,
      isM3U: !!user.isM3U,
      username: user.username || "",
      server: user.server || "",
      m3uUrl: user.m3uUrl || "",
      addedAt: Date.now(),
    };
    if (!user.isM3U && user.password) {
      const sealed = await sealSecret(user.password);
      if (sealed.password) entry.password = sealed.password;
      else {
        entry.pwEnc = sealed.pwEnc;
        entry.pwIv = sealed.pwIv;
      }
    }
    savedLists.push(entry);
  }
  persistSavedLists();
  return entry;
}

async function migrateSavedListsFromSession() {
  loadSavedListsRegistry();
  if (savedLists.length) return;
  const saved = await loadSession();
  if (!saved || !((saved.username && saved.password) || saved.m3uUrl)) return;
  const entry = await upsertSavedList(saved, defaultListName(saved));
  if (entry && !activeListId) setActiveListId(entry.id);
}

function removeSavedList(id) {
  savedLists = savedLists.filter((l) => l.id !== id);
  persistSavedLists();
  if (activeListId === id) {
    setActiveListId(savedLists.length ? savedLists[0].id : null);
  }
}

function renameSavedList(id, name) {
  const entry = savedLists.find((l) => l.id === id);
  if (!entry || !name) return;
  entry.name = String(name).trim() || entry.name;
  persistSavedLists();
}

async function loadAllListsMerged() {
  const merged = [];
  const cats = {};
  const byId = new Map();
  let chno = 1;
  for (const entry of savedLists) {
    const user = await listEntryToUser(entry);
    const text = await readListCache(user);
    if (!text || detectProviderListError(text)) continue;
    parseM3U(text, { listId: entry.id, listName: entry.name, prefixId: true });
    channelsData.forEach((ch) => {
      ch.chno = chno++;
      merged.push(ch);
      byId.set(ch.id, ch);
      if (!cats[ch.category]) cats[ch.category] = [];
      cats[ch.category].push(ch);
    });
  }
  channelsData = merged;
  categoriesData = cats;
  channelById = byId;
  epgResolvedIds = {};
}

async function switchToList(listId) {
  if (!listId || listId === activeListId) return;
  const prevListId = activeListId;
  const prevUser = currentUser;
  const snap = snapshotChannelState();
  setActiveListId(listId);
  showSpinner(true, "Cargando lista…");
  try {
    if (listId === ALL_LISTS_ID) {
      await loadAllListsMerged();
      if (!channelsData.length) throw new Error("No hay listas en caché");
      currentUser = { username: "Todas las listas", isM3U: true, isMerged: true };
    } else {
      const entry = savedLists.find((l) => l.id === listId);
      if (!entry) throw new Error("Lista no encontrada");
      const user = await listEntryToUser(entry);
      currentUser = user;
      currentServer = user.server || "";
      await saveSession(currentUser);
      const cached = await readListCache(user);
      if (cached && !detectProviderListError(cached)) {
        parseM3U(cached, currentListMeta(false));
        tagChannelsWithList(entry);
      }
      if (!channelsData.length) {
        const ok = await performLoginAction(user.server, user.username, user.password, user.m3uUrl, entry.name, {
          noActivate: true,
        });
        if (!ok && !channelsData.length) throw new Error("No se pudo cargar la lista");
      }
    }
    searchQuery = "";
    const search = document.getElementById("channelSearch");
    if (search) search.value = "";
    renderCategories();
    const names = listCategoryNames();
    if (names[0]) selectCategory(names[0]);
    renderListSelector();
    const label =
      listId === ALL_LISTS_ID ? "Todas las listas" : (savedLists.find((l) => l.id === listId) || {}).name || "Lista";
    showToast("Mostrando: " + label);
  } catch (e) {
    setActiveListId(prevListId);
    currentUser = prevUser;
    restoreChannelState(snap);
    showToast((e && e.message) || "Error al cambiar de lista");
  } finally {
    showSpinner(false);
  }
}

function renderListSelector() {
  const sel = document.getElementById("listSelect");
  if (sel) {
    sel.hidden = true;
    sel.innerHTML = "";
  }
  const listsBtn = document.getElementById("listsBtn");
  if (listsBtn) listsBtn.hidden = true;
  fillSettingsListBox();
  refreshListDebug();
  updateChannelColumnTitle();
}

function updateChannelColumnTitle() {
  const title = document.getElementById("channelColumnTitle");
  if (!title) return;
  if (searchQuery) return;
  const name = activeListLabel();
  title.textContent = name && name !== "Ninguna" ? name : "Canales";
}

function renderListsManagePanel() {
  const ul = document.getElementById("listsManageList");
  if (!ul) return;
  ul.innerHTML = "";
  savedLists.forEach((entry) => {
    const li = document.createElement("li");
    li.className = "lists-manage-item";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "lists-rename-input";
    nameInput.value = entry.name;
    nameInput.title = "Nombre de la lista";
    nameInput.addEventListener("change", () => {
      renameSavedList(entry.id, nameInput.value);
      renderListSelector();
    });
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "lists-del-btn";
    delBtn.textContent = "Eliminar";
    delBtn.title = "Quitar esta lista guardada";
    delBtn.addEventListener("click", () => {
      if (savedLists.length <= 1) {
        showToast("Debe quedar al menos una lista");
        return;
      }
      removeSavedList(entry.id);
      renderListsManagePanel();
      renderListSelector();
      if (activeListId === entry.id || !savedLists.some((l) => l.id === activeListId)) {
        switchToList(savedLists[0] ? savedLists[0].id : null);
      }
    });
    li.appendChild(nameInput);
    li.appendChild(delBtn);
    ul.appendChild(li);
  });
}

function showListsOverlay(show) {
  const overlay = document.getElementById("listsOverlay");
  if (!overlay) return;
  if (show) {
    renderListsManagePanel();
    overlay.hidden = false;
    overlay.classList.add("is-open");
  } else {
    overlay.classList.remove("is-open");
    overlay.hidden = true;
    stopAddListPolling();
  }
}

function stopAddListPolling() {
  listAddPollGen++;
  if (listAddPollTimer) {
    clearInterval(listAddPollTimer);
    listAddPollTimer = null;
  }
}

function startAddListPolling() {
  stopAddListPolling();
  const myGen = listAddPollGen;
  const deviceId = showDeviceId();
  const qrBox = document.getElementById("listsAddQr");
  if (qrBox) {
    const base = (window.location.origin + window.location.pathname).replace(/[^/]*$/, "");
    renderUploadQr(base + "upload.php?id=" + encodeURIComponent(deviceId), "listsAddQr");
  }
  async function tick() {
    if (myGen !== listAddPollGen) return;
    try {
      const res = await fetch("api_dispositivos.php?id=" + encodeURIComponent(deviceId));
      const data = await res.json();
      if (myGen !== listAddPollGen) return;
      if (data && data.status === "vaciar") {
        await handleRemoteVaciar(data);
        return;
      }
      if (!data || data.status === "esperando" || !(data.serverUrl || data.m3uUrl)) return;
      if (assignmentShouldIgnore(data)) return;
      stopAddListPolling();
      showListsOverlay(false);
      await performLoginAction(data.serverUrl, data.username, data.password, data.m3uUrl, data.listName);
      showToast("Lista añadida");
    } catch (e) {}
  }
  tick();
  listAddPollTimer = setInterval(tick, 5000);
}

function initListManager() {
  loadSavedListsRegistry();
  const sel = document.getElementById("listSelect");
  if (sel) {
    sel.addEventListener("change", () => {
      if (sel.value) switchToList(sel.value);
    });
  }
  const listsBtn = document.getElementById("listsBtn");
  if (listsBtn) {
    listsBtn.addEventListener("click", () => showListsOverlay(true));
  }
  const closeBtn = document.getElementById("listsCloseBtn");
  if (closeBtn) closeBtn.addEventListener("click", () => showListsOverlay(false));
  const addBtn = document.getElementById("listsAddBtn");
  if (addBtn) {
    addBtn.addEventListener("click", () => {
      const addPanel = document.getElementById("listsAddPanel");
      if (addPanel) addPanel.hidden = !addPanel.hidden;
      if (addPanel && !addPanel.hidden) startAddListPolling();
      else stopAddListPolling();
    });
  }
  const overlay = document.getElementById("listsOverlay");
  if (overlay) {
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) showListsOverlay(false);
    });
  }
}

async function signedStreamHref(url) {
  const now = Math.floor(Date.now() / 1000);
  const hit = signCache.get(url);
  if (hit && hit.exp - 90 > now) return hit.href;
  const unsigned = "stream.php?url=" + encodeURIComponent(url);
  try {
    const res = await fetch("sign.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: url }),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (!data || !data.ok || !data.href) throw new Error((data && data.error) || "sin firma");
    signCache.set(url, { href: data.href, exp: data.exp });
    return data.href;
  } catch (e) {
    logPlayback("firma", "sign.php no disponible, se usa el relé sin firmar");
    return unsigned;
  }
}

function applyUiMode() {
  if (isTvLayout()) {
    document.body.classList.remove("ui-large", "ui-contrast");
    return;
  }
  const mode = localStorage.getItem(UI_KEY) || "normal";
  document.body.classList.toggle("ui-large", mode === "large" || mode === "contrast");
  document.body.classList.toggle("ui-contrast", mode === "contrast");
}

function cycleUiMode() {
  const order = ["normal", "large", "contrast"];
  const cur = localStorage.getItem(UI_KEY) || "normal";
  const next = order[(order.indexOf(cur) + 1) % order.length];
  localStorage.setItem(UI_KEY, next);
  applyUiMode();
  paintVirtualWindow(true);
  showToast(next === "normal" ? "Texto normal" : next === "large" ? "Texto grande" : "Alto contraste");
}

function isSplashActive() {
  const html = document.documentElement;
  return (
    html.classList.contains("needs-splash") &&
    !html.classList.contains("splash-done") &&
    !html.classList.contains("splash-leaving")
  );
}

function dismissSplash(instant) {
  const html = document.documentElement;
  const after = () => {
    try {
      detectDevice();
      showDeviceId();
    } catch (e) {}
    if (isLoginScreenActive() && !remoteLoginBusy && !liveSession) initTvLoginFocus();
    try {
      checkNativeApkUpdate();
    } catch (e2) {}
  };
  if (html.classList.contains("splash-done")) return;
  if (!html.classList.contains("needs-splash")) {
    html.classList.add("splash-done");
    after();
    return;
  }
  if (instant) {
    html.classList.add("splash-done");
    html.classList.remove("needs-splash", "splash-leaving");
    after();
    return;
  }
  if (html.classList.contains("splash-leaving")) return;
  html.classList.add("splash-leaving");
  window.setTimeout(() => {
    html.classList.add("splash-done");
    html.classList.remove("needs-splash", "splash-leaving");
    after();
  }, 600);
}

function initSplash() {
  const html = document.documentElement;
  html.classList.add("needs-splash");
  html.classList.remove("splash-done", "splash-leaving");
  if (canAutoLoginFromCache()) html.classList.add("has-session");
  const splash = document.getElementById("splashScreen");
  if (!splash) {
    html.classList.add("splash-done");
    html.classList.remove("needs-splash");
    return;
  }
  splash.addEventListener("click", () => dismissSplash());
  const splashMs =
    document.documentElement.classList.contains("is-native-tv") || isTvLayout() ? 2200 : SPLASH_MS;
  window.setTimeout(() => dismissSplash(), splashMs);
  prefetchEPG();
}

/********** DEVICE ID & CARGA REMOTA **********/
function getDeviceId() {
  const KEY = "device_id";
  function formatId(raw) {
    const clean = String(raw || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 6);
    if (clean.length !== 6) return String(raw || "").toUpperCase();
    return clean.slice(0, 2) + "-" + clean.slice(2, 4) + "-" + clean.slice(4);
  }
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      try {
        id = sessionStorage.getItem(KEY);
      } catch (e) {}
    }
    if (!id) {
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      id = "";
      for (let i = 0; i < 6; i++) id += chars.charAt(Math.floor(Math.random() * chars.length));
      id = formatId(id);
    } else {
      id = formatId(id);
    }
    localStorage.setItem(KEY, id);
    try {
      sessionStorage.setItem(KEY, id);
    } catch (e) {}
    return id;
  } catch (e) {
    if (!getDeviceId._mem) {
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      let id = "";
      for (let i = 0; i < 6; i++) id += chars.charAt(Math.floor(Math.random() * chars.length));
      getDeviceId._mem = formatId(id);
    }
    return getDeviceId._mem;
  }
}

/**
 * Dibuja el QR de carga remota. Lleva el Device ID dentro de la URL, así que
 * escanearlo abre el formulario con el dispositivo ya elegido y en el móvil
 * solo queda pegar la lista: teclear ese código en una tele es lo más incómodo
 * de todo el proceso.
 */
function renderUploadQr(url, canvasId) {
  const canvas = document.getElementById(canvasId || "uploadQr");
  if (!canvas || typeof qrcode === "undefined") return;
  try {
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();

    const modulos = qr.getModuleCount();
    const ctx = canvas.getContext("2d");
    // Margen obligatorio del formato: sin zona de silencio muchos lectores no
    // llegan a reconocer el código.
    const quiet = 2;
    const escala = Math.max(1, Math.floor(canvas.width / (modulos + quiet * 2)));
    const lado = escala * (modulos + quiet * 2);
    canvas.width = lado;
    canvas.height = lado;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, lado, lado);
    ctx.fillStyle = "#000000";
    for (let f = 0; f < modulos; f++) {
      for (let c = 0; c < modulos; c++) {
        if (qr.isDark(f, c)) {
          ctx.fillRect((c + quiet) * escala, (f + quiet) * escala, escala, escala);
        }
      }
    }
    canvas.hidden = false;
  } catch (e) {
    canvas.hidden = true;
  }
}

function showDeviceId() {
  const deviceId = getDeviceId();
  const displayEl = document.getElementById("deviceIdDisplay");
  if (displayEl) displayEl.textContent = deviceId;
  const base = (window.location.origin + window.location.pathname).replace(/[^/]*$/, "");
  const uploadUrl = base + "upload.php";
  const uploadUrlEl = document.getElementById("uploadUrlDisplay");
  if (uploadUrlEl) uploadUrlEl.textContent = uploadUrl;
  renderUploadQr(uploadUrl + "?id=" + encodeURIComponent(deviceId));
  return deviceId;
}

function stopRemotePolling() {
  remotePollGen++;
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
  if (remotePollDelayTimer) {
    clearTimeout(remotePollDelayTimer);
    remotePollDelayTimer = null;
  }
}

function markSessionLive() {
  liveSession = true;
  logoutRequested = false;
  stopRemotePolling();
}

function snapshotChannelState() {
  return {
    channels: channelsData.slice(),
    categories: categoriesData,
    byId: channelById,
  };
}

function restoreChannelState(snap) {
  if (!snap || !snap.channels || !snap.channels.length) return false;
  channelsData = snap.channels;
  categoriesData = snap.categories || {};
  channelById = snap.byId || new Map(snap.channels.map((ch) => [ch.id, ch]));
  return true;
}

function applyListOrKeep(text) {
  const snap = snapshotChannelState();
  parseM3U(text, currentListMeta(false));
  const parsed = (lastParseDebug && lastParseDebug.parsed) || channelsData.length;
  listLoadLog(
    "parse",
    parsed +
      " canales · " +
      ((lastParseDebug && lastParseDebug.bytes) || 0) +
      " bytes · " +
      ((lastParseDebug && lastParseDebug.extinf) || 0) +
      " EXTINF"
  );
  if (channelsData.length) return true;
  if (restoreChannelState(snap)) {
    listLoadLog("parse", "0 canales nuevos; se mantiene la lista anterior (" + snap.channels.length + ")");
    showToast("No se pudo actualizar la lista; se mantiene la anterior");
    return true;
  }
  listLoadLog("parse", "0 canales y no había lista anterior");
  return false;
}

function enterChannelView(user) {
  try {
    finishLogin(user);
  } catch (e) {
    if (channelsData.length) {
      showToast((e && e.message) || "Error al entrar");
    } else {
      throw e;
    }
  }
  if (channelsData.length) {
    markSessionLive();
    listLoadLog("ok", activeListLabel() + " · " + channelsData.length + " canales");
  }
  try {
    dismissSplash(true);
    showScreen("main");
    // No dejar el foco en Recargar (OK del mando reiniciaría toda la app).
    const reload = document.getElementById("forceReloadBtn");
    if (reload) {
      reload.classList.remove("login-focus");
      try {
        reload.blur();
      } catch (e) {}
    }
    if (document.activeElement && document.activeElement.blur) {
      try {
        document.activeElement.blur();
      } catch (e) {}
    }
  } catch (e) {}
  detectDevice();
  try {
    const entry = savedLists.find((l) => l.id === activeListId);
    if (entry && activeListId !== ALL_LISTS_ID) tagChannelsWithList(entry);
  } catch (e) {
    listLoadLog("ui", "tag listas: " + String((e && e.message) || e));
  }
  try {
    renderCategories();
    renderListSelector();
    updateChannelColumnTitle();
  } catch (e) {
    const msg = String((e && e.message) || e || "desconocido");
    listLoadLog("ui", "error al pintar categorías/canales: " + msg);
    showToast("Error al mostrar canales: " + msg, 10000);
  }
  try {
    requestAnimationFrame(() => {
      try {
        paintVirtualWindow(true);
        if (isTvLayout()) {
          focusTvCategoryColumn();
          updateCursorVisuals();
        }
      } catch (e2) {
        listLoadLog("ui", "error al pintar rejilla: " + String((e2 && e2.message) || e2));
        showToast("Error al pintar canales: " + String((e2 && e2.message) || e2), 10000);
      }
    });
  } catch (e) {}
  try {
    if (!currentlyPlayingId) restoreLastChannel();
  } catch (e) {}
}

function startRemotePolling(opts) {
  if (clearListsInProgress && !(opts && opts.delayMs)) return;
  if (liveSession && channelsData.length && !logoutRequested) return;
  const deviceId = showDeviceId();
  stopRemotePolling();
  const delayMs = (opts && opts.delayMs) || 0;
  const intervalMs = (opts && opts.intervalMs) || 2500;
  listLoadLog(
    "qr",
    "escuchando Device ID " +
      deviceId +
      (delayMs ? " · pausa " + Math.round(delayMs / 1000) + "s para escribir Xtream/M3U" : "")
  );
  const myGen = remotePollGen;

  async function tick() {
    if (myGen !== remotePollGen) return;
    if (remoteLoginBusy) return;
    if (liveSession && channelsData.length && !logoutRequested) {
      stopRemotePolling();
      return;
    }
    try {
      const res = await fetch("api_dispositivos.php?id=" + encodeURIComponent(deviceId) + "&_=" + Date.now(), {
        cache: "no-store",
      });
      const data = await res.json();
      if (myGen !== remotePollGen) return;
      if (data && data.status === "vaciar") {
        await handleRemoteVaciar(data);
        return;
      }
      if (liveSession && channelsData.length && !logoutRequested) return;
      const hasList = !!(data && (data.serverUrl || data.m3uUrl || (data.username && data.password)));
      if (!data || data.status === "esperando" || !hasList) return;
      if (assignmentShouldIgnore(data)) {
        const fp = assignmentFingerprint(data);
        if (fp !== lastIgnoreLogFp) {
          lastIgnoreLogFp = fp;
          listLoadLog("qr", "lista remota ignorada (borrada o fallida). Envía otra o escribe Xtream/M3U.");
          setLoginStatus("Lista anterior descartada. Escribe Xtream/M3U o envía una lista nueva con el QR.");
        }
        return;
      }
      try {
        sessionStorage.removeItem(LOGOUT_AT_KEY);
      } catch (e) {}
      lastIgnoreLogFp = "";
      listLoadLog(
        "qr",
        "lista recibida · " +
          (data.m3uUrl ? "m3u" : "xtream") +
          (data.listName ? " · " + data.listName : "")
      );
      setLoginStatus("Lista recibida. Cargando canales…");
      try {
        const reloadBusy = document.getElementById("forceReloadBtn");
        if (reloadBusy) {
          reloadBusy.disabled = true;
          reloadBusy.classList.remove("login-focus");
          try {
            reloadBusy.blur();
          } catch (e) {}
        }
      } catch (e) {}
      const ok = await performLoginAction(data.serverUrl, data.username, data.password, data.m3uUrl, data.listName, {
        fresh: true,
      });
      if (ok || liveSession || channelsData.length) {
        try {
          sessionStorage.removeItem(IGNORE_ASSIGN_KEY);
        } catch (e) {}
        stopRemotePolling();
      } else if (!loginCancelled) {
        rememberIgnoredAssignment(data);
        lastIgnoreLogFp = assignmentFingerprint(data);
        listLoadLog("qr", "lista remota falló; no se reintenta hasta un envío nuevo");
        const errEl = document.getElementById("loginError");
        setLoginStatus((errEl && errEl.textContent) || "No se pudieron cargar los canales.");
      }
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/JSON|Unexpected token|<\?php|<!DOCTYPE/i.test(msg)) {
        listLoadLog("qr", "poll: el servidor no devolvió JSON (se reintenta)");
        return;
      }
      setLoginStatus(msg || "Error al leer la lista remota.");
    }
  }

  function arm() {
    if (myGen !== remotePollGen) return;
    tick();
    if (myGen !== remotePollGen) return;
    pollingInterval = setInterval(tick, intervalMs);
  }

  if (delayMs > 0) {
    remotePollDelayTimer = setTimeout(arm, delayMs);
  } else {
    arm();
  }
}

function isProxyFailure(response, data, rawText) {
  const status = response ? response.status : 0;
  const err = data && (data.error || data.message);
  const errStr = err ? String(err) : "";
  if (status >= 500 || status === 400 || status === 403) return true;
  if (data && data.error === "proxy_error") return true;
  if (/proxy_error|Error de conexión|no se pudo conectar|Endpoint no permitido|Host no permitido/i.test(errStr)) {
    return true;
  }
  if (rawText && /<!DOCTYPE|<html/i.test(rawText)) return true;
  return false;
}

function xtreamLoginFailureMessage(response, data, rawText) {
  if (isProxyFailure(response, data, rawText)) {
    const detail = data && (data.message || data.error);
    return detail && String(detail) !== "proxy_error"
      ? String(detail)
      : "No se pudo conectar con el servidor (error de red o proxy)";
  }
  return "Credenciales inválidas.";
}

/********** MOTOR CENTRAL DE LOGIN **********/
async function performLoginAction(serverUrl, username, password, m3uUrl, listName, opts) {
  if (remoteLoginBusy) {
    loginCancelled = true;
    try {
      if (loginAbort) loginAbort.abort();
    } catch (e) {}
    let waited = 0;
    while (remoteLoginBusy && waited < 2000) {
      await new Promise((r) => setTimeout(r, 50));
      waited += 50;
    }
    remoteLoginBusy = false;
    if (liveSession && channelsData.length) {
      showSpinner(false);
      return true;
    }
  }
  remoteLoginBusy = true;
  loginCancelled = false;
  try {
    const reloadBusy = document.getElementById("forceReloadBtn");
    if (reloadBusy) {
      reloadBusy.classList.remove("login-focus");
      reloadBusy.disabled = true;
      try {
        reloadBusy.blur();
      } catch (e) {}
    }
  } catch (e) {}
  pendingListName = listName ? String(listName).trim() : null;
  serverUrl = (serverUrl || "").trim();
  username = (username || "").trim();
  password = (password || "").trim();
  m3uUrl = (m3uUrl || "").trim();
  const fromGetPhp = !username && xtreamFromM3uUrl(m3uUrl);
  if (fromGetPhp) {
    serverUrl = fromGetPhp.server;
    username = fromGetPhp.username;
    password = fromGetPhp.password;
    listLoadLog("lista", "get.php con usuario · se entra como Xtream " + username + " @ " + serverUrl);
    m3uUrl = "";
  }
  const skipCache = !!(opts && opts.fresh) && urlLooksLikeSingleStream(m3uUrl);
  listLoadLog(
    "login",
    (username && password ? "xtream " + username : m3uUrl ? "m3u" : "sin datos") +
      (listName ? " · " + listName : "") +
      (skipCache ? " · sin caché" : "")
  );
  setLoginStatus("Descargando lista... Por favor espera.");
  showSpinner(true, "Conectando...");

  const watchdog = setTimeout(() => {
    loginCancelled = true;
    try {
      if (loginAbort) loginAbort.abort();
    } catch (e) {}
    listLoadLog("timeout", "la carga no terminó a tiempo");
    showSpinner(false);
    setLoginStatus("La carga tardó demasiado. Si pegaste la URL de un canal (…/live/id.m3u8), recarga: ahora se abre como un solo canal.");
  }, username && password ? 35000 : 22000);

  // Xtream si hay usuario+clave. M3U solo si no hay Xtream (evita basura de autocompletado).
  const hasXtream = !!(username && password);
  const useM3u = !hasXtream && !!m3uUrl;
  if (hasXtream && !serverUrl) {
    serverUrl = "http://masquecero.net";
  }

  try {
    if (useM3u) {
      try {
        currentServer = new URL(m3uUrl).origin;
      } catch (err) {}
      currentUser = { username: "Invitado M3U", isM3U: true, m3uUrl: m3uUrl, server: currentServer };
      if (urlLooksLikeSingleStream(m3uUrl)) {
        showSpinner(true, "Abriendo canal…");
        await saveSession(currentUser);
        adoptSingleStreamChannel(m3uUrl, listName);
        const streamEntry = await upsertSavedList(currentUser, listName || "Canal directo");
        tagChannelsWithList(streamEntry);
        pendingListName = null;
        if (streamEntry && !(opts && opts.noActivate)) setActiveListId(streamEntry.id);
        enterChannelView(currentUser);
        showSpinner(false);
        return true;
      }
      saveSession(currentUser);
      const cachedM3u = skipCache ? null : await withTimeout(readListCache(currentUser), 1500, null);
      if (cachedM3u && !detectProviderListError(cachedM3u)) {
        listLoadLog("caché", "m3u local " + cachedM3u.length + " bytes");
        parseM3U(cachedM3u, currentListMeta(false));
        if (channelsData.length) {
          enterChannelView(currentUser);
          showSpinner(true, "Actualizando lista...");
        }
      } else if (skipCache) {
        listLoadLog("caché", "omitida (carga nueva)");
      }

      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      loginAbort = ac;
      showSpinner(true, "Descargando lista…");
      listLoadLog("relé", "pidiendo M3U al proxy…");
      const m3uTimer = ac ? setTimeout(() => ac.abort(), 18000) : null;
      let response;
      try {
        response = await fetch("xtream_proxy.php?direct_url=" + encodeURIComponent(m3uUrl), {
          cache: "no-store",
          signal: ac ? ac.signal : undefined,
        });
      } catch (netErr) {
        if (channelsData.length) {
          showSpinner(false);
          markSessionLive();
          return true;
        }
        throw new Error("No se pudo cargar la URL.");
      } finally {
        if (m3uTimer) clearTimeout(m3uTimer);
        if (loginAbort === ac) loginAbort = null;
      }
      const m3uContent = await response.text();
      if (loginCancelled) return liveSession && channelsData.length > 0;
      listLoadLog("descarga", "m3u HTTP " + response.status + " · " + (m3uContent ? m3uContent.length : 0) + " bytes");
      if (m3uContent.includes("Error al cargar") || m3uContent.trim() === "") {
        listLoadLog("error", "proxy vacío o Error al cargar");
        if (channelsData.length) {
          showSpinner(false);
          markSessionLive();
          return true;
        }
        throw new Error("No se pudo cargar la URL.");
      }
      if (m3uContent.trim().charAt(0) === "{" || /<!DOCTYPE|<html/i.test(m3uContent)) {
        let msg = "No se pudo cargar la URL.";
        try {
          const err = JSON.parse(m3uContent);
          if (err && err.message) msg = err.message;
        } catch (e) {}
        if (channelsData.length) {
          showSpinner(false);
          markSessionLive();
          return true;
        }
        throw new Error(msg);
      }
      const listaConError = detectProviderListError(m3uContent);
      if (!applyListOrKeep(m3uContent)) {
        if (looksLikeHlsMediaPlaylist(m3uContent) || urlLooksLikeSingleStream(m3uUrl)) {
          adoptSingleStreamChannel(m3uUrl, listName);
        } else {
          throw new Error(
            listaConError ? "El proveedor responde: " + listaConError : "La lista no contiene canales"
          );
        }
      }
      const entry = await upsertSavedList(currentUser, listName || defaultListName(currentUser, listName));
      tagChannelsWithList(entry);
      pendingListName = null;
      if (!(opts && opts.noActivate) && entry && !(activeListId === ALL_LISTS_ID && savedLists.length > 1)) {
        setActiveListId(entry.id);
      }
      if (activeListId === ALL_LISTS_ID && savedLists.length > 1) {
        await loadAllListsMerged();
        currentUser = { username: "Todas las listas", isM3U: true, isMerged: true };
      }
      enterChannelView(currentUser);
      renderListSelector();
      checkAccountExpiryFromChannels();
      showSpinner(false);
      writeListCache(currentUser, m3uContent);
      saveSession(currentUser);
      return true;
    }

    if (hasXtream) {
      currentServer = serverUrl;
      const pendingUser = { username, password, server: serverUrl, isM3U: false };
      const cachedXt = skipCache ? null : await withTimeout(readListCache(pendingUser), 1500, null);
      if (cachedXt && !detectProviderListError(cachedXt)) {
        parseM3U(cachedXt, currentListMeta(false));
        if (channelsData.length) {
          currentUser = pendingUser;
          await saveSession(currentUser);
          enterChannelView(currentUser);
          showSpinner(false);
        }
      }

      // Si ya hay canales en pantalla, la validación no bloquea con spinner.
      if (!(liveSession && channelsData.length)) showSpinner(true, "Validando acceso…");
      listLoadLog("xtream", "validando " + username + " @ " + serverUrl);
      let response;
      try {
        response = await fetchXtream("player_api.php", { username, password }, serverUrl, { timeoutMs: 20000 });
      } catch (netErr) {
        if (loginCancelled || (netErr && netErr.name === "AbortError")) {
          if (channelsData.length) {
            showSpinner(false);
            markSessionLive();
            return true;
          }
          throw new Error("Validación cancelada o sin respuesta del servidor");
        }
        if (channelsData.length) {
          showSpinner(false);
          markSessionLive();
          showToast("Sin respuesta del servidor; usando lista en caché");
          return true;
        }
        throw new Error("No se pudo conectar con el servidor Xtream");
      }
      const rawText = await response.text();
      if (loginCancelled) {
        showSpinner(false);
        return liveSession && channelsData.length > 0;
      }
      let data = null;
      try {
        data = JSON.parse(rawText);
      } catch (e) {
        data = null;
      }

      if (!data || !data.user_info) {
        if (channelsData.length) {
          showSpinner(false);
          markSessionLive();
          showToast("No se pudo validar; se mantiene la lista en caché");
          return true;
        }
        throw new Error(
          isProxyFailure(response, data, rawText)
            ? xtreamLoginFailureMessage(response, data, rawText)
            : "No se pudo leer la respuesta del servidor Xtream"
        );
      }

      if (Number(data.user_info.auth) !== 1) {
        if (channelsData.length) {
          showSpinner(false);
          showToast("Cuenta no válida en el servidor; se mantiene la lista en caché");
          return true;
        }
        throw new Error("Credenciales inválidas.");
      }

      currentUser = { username, password, server: serverUrl, info: data.user_info, isM3U: false };
      saveSession(currentUser);
      if (!(liveSession && channelsData.length)) {
        setLoginStatus("Descargando canales...");
        showSpinner(true, "Descargando canales…");
      }
      try {
        await loadM3UFromXtream();
      } catch (loadErr) {
        if (channelsData.length) {
          showSpinner(false);
          markSessionLive();
          showToast((loadErr && loadErr.message) || "No se pudo actualizar; se mantiene la caché");
          return true;
        }
        throw loadErr;
      }
      if (loginCancelled) {
        showSpinner(false);
        return liveSession && channelsData.length > 0;
      }
      const entry = await upsertSavedList(currentUser, listName || defaultListName(currentUser, listName));
      tagChannelsWithList(entry);
      pendingListName = null;
      if (!(opts && opts.noActivate) && entry && !(activeListId === ALL_LISTS_ID && savedLists.length > 1)) {
        setActiveListId(entry.id);
      }
      if (activeListId === ALL_LISTS_ID && savedLists.length > 1) {
        await loadAllListsMerged();
        currentUser = { username: "Todas las listas", isM3U: true, isMerged: true };
      }
      enterChannelView(currentUser);
      renderListSelector();
      if (currentServer.includes("acortador.vip")) checkAccountExpiryFromChannels();
      showSpinner(false);
      return true;
    }

    throw new Error("Escanea el QR para cargar la lista.");
  } catch (error) {
    pendingListName = null;
    showSpinner(false);
    const msg = (error && error.message) || "Error al iniciar sesión.";
    listLoadLog("error", msg);
    setLoginStatus(msg);
    if (liveSession || channelsData.length) {
      showToast(msg);
      if (channelsData.length) markSessionLive();
      const main = document.getElementById("mainScreen");
      if (main && !main.classList.contains("active") && channelsData.length) {
        try {
          showScreen("main");
        } catch (e) {}
      }
      return false;
    }
    showScreen("login");
    // No reiniciar el poll aquí: provoca tick() al instante y bucles.
    if (!pollingInterval && !remotePollDelayTimer && !liveSession) startRemotePolling();
    return false;
  } finally {
    clearTimeout(watchdog);
    remoteLoginBusy = false;
    showSpinner(false);
    try {
      const reloadBusy = document.getElementById("forceReloadBtn");
      if (reloadBusy) reloadBusy.disabled = false;
    } catch (e) {}
    if (liveSession && channelsData.length) stopRemotePolling();
  }
}

/********** AUTO-LOGIN **********/
function cancelLogin() {
  loginCancelled = true;
  try {
    if (loginAbort) loginAbort.abort();
  } catch (e) {}
  showSpinner(false);
  if (channelsData.length) {
    markSessionLive();
    try {
      showScreen("main");
    } catch (e) {}
    setLoginStatus("");
    showToast("Carga en segundo plano cancelada");
    return;
  }
  setLoginStatus("Entrada automática cancelada. Escanea el QR para cargar la lista.");
  if (!pollingInterval && !remotePollDelayTimer && !liveSession) startRemotePolling();
}

/**
 * Registra el service worker, que es lo que permite instalar la web como
 * aplicación en Android. Se hace tras la carga para no competir por la red con
 * la lista de canales, y cualquier fallo se ignora: es una mejora, no un
 * requisito para que el reproductor funcione.
 */
/**
 * Botón de instalación propio. Chrome dispara `beforeinstallprompt` cuando la
 * web cumple los requisitos, pero su aviso automático es discreto y se pierde;
 * con un botón visible en la pantalla de inicio se instala a la primera.
 */
function prepararInstalacion() {
  const boton = document.getElementById("installBtn");
  if (!boton) return;
  let peticion = null;

  window.addEventListener("beforeinstallprompt", (ev) => {
    // Sin esto Chrome muestra su propio aviso y competiría con el botón.
    ev.preventDefault();
    peticion = ev;
    boton.hidden = false;
  });

  boton.addEventListener("click", async () => {
    if (!peticion) return;
    boton.disabled = true;
    try {
      peticion.prompt();
      await peticion.userChoice;
    } catch (e) {}
    // La petición solo sirve una vez.
    peticion = null;
    boton.hidden = true;
    boton.disabled = false;
  });

  window.addEventListener("appinstalled", () => {
    peticion = null;
    boton.hidden = true;
  });
}

function registrarServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (isNativeApp() || nativeTvFlag() !== null) return;
  if (window.location.protocol !== "https:" && window.location.hostname !== "localhost") return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
}

function adSlotVisibleHere() {
  if (isTvLayout() || document.documentElement.classList.contains("is-native-tv")) return true;
  return window.matchMedia("(min-width: 1201px)").matches;
}

function initManualLogin() {
  const form = document.getElementById("loginForm");
  if (!form || form.dataset.bound === "1") return;
  form.dataset.bound = "1";
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (isTvChrome()) return;
    const server = (document.getElementById("loginServer") || {}).value || "";
    const user = (document.getElementById("loginUser") || {}).value || "";
    const pass = (document.getElementById("loginPass") || {}).value || "";
    const m3u = (document.getElementById("loginM3u") || {}).value || "";
    if (!(user && pass) && !String(m3u).trim()) {
      setLoginStatus("Escribe usuario y contraseña, o un enlace M3U.");
      return;
    }
    listLoadLog("formulario", user && pass ? "xtream" : "m3u");
    performLoginAction(server, user, pass, m3u, null, { fresh: true });
  });
}

function initAdSlot() {
  const slot = document.getElementById("adSlot");
  const img = document.getElementById("adSlotImg");
  const link = document.getElementById("adSlotLink");
  if (!slot || !img || !link) return;
  slot.hidden = true;
  link.tabIndex = -1;
  img.tabIndex = -1;
  if (!adSlotVisibleHere()) return;

  fetch("ads_api.php")
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const ads = data && Array.isArray(data.ads) ? data.ads : [];
      if (!ads.length) {
        slot.hidden = true;
        return;
      }
      let index = 0;
      let timer = null;
      const interval = Math.max(3000, parseInt(data.interval, 10) || 9000);

      function show(i) {
        const ad = ads[i];
        if (!ad || !ad.src) return;
        img.src = ad.src;
        if (ad.href) {
          link.href = ad.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        } else {
          link.removeAttribute("href");
          link.removeAttribute("target");
        }
      }

      function stop() {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      }

      function start() {
        if (timer || ads.length < 2) return;
        timer = setInterval(() => {
          index = (index + 1) % ads.length;
          show(index);
        }, interval);
      }

      show(0);
      slot.hidden = false;
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) stop();
        else start();
      });
      start();
    })
    .catch(() => {
      slot.hidden = true;
    });
}

window.addEventListener("DOMContentLoaded", () => {
  detectDevice();
  forceTvShell();
  refreshNativeTvFlag();
  // Reaplicar tras el script nativo (a veces quita is-tv si flavor=mobile).
  [400, 1200, 3000].forEach((ms) => {
    setTimeout(() => {
      try {
        detectDevice();
        forceTvShell();
        paintVirtualWindow(true);
      } catch (e) {}
    }, ms);
  });
  applyUiMode();
  initNativeEnginePicker();
  try {
    const session = localStorage.getItem(SESSION_KEY);
    if (session && !localStorage.getItem(LAST_LIST_KEY)) localStorage.setItem(LAST_LIST_KEY, session);
  } catch (e) {}
  initSplash();
  initChannelTools();
  initChannelView();
  initAudioBoost();
  initSettingsPanel();
  initDnsPanel();
  initListManager();
  initAdSlot();
  initManualLogin();
  bindFullscreenButtons();
  registrarServiceWorker();
  prepararInstalacion();
  showDeviceId();
  refreshListDebug();
  initTvLoginFocus();
  // Siempre escuchar el QR; el auto-login no debe dejar la TV sin poll.
  startRemotePolling();
  startVaciarWatch();

  loadSession().then(async (saved) => {
    await migrateSavedListsFromSession();
    if (!saved) return;
    const canAutoLogin = !!((saved.username && saved.password) || saved.m3uUrl);
    if (!canAutoLogin) return;

    setTimeout(() => {
      if (loginCancelled || liveSession || remoteLoginBusy || lastHandledVaciarTs()) return;
      performLoginAction(saved.server, saved.username, saved.password, saved.m3uUrl).then((ok) => {
        if (ok || liveSession) stopRemotePolling();
      });
    }, 1200);
  });
});

window.addEventListener("resize", () => {
  detectDevice();
  applyUiMode();
  paintVirtualWindow(true);
  layoutNativePlayer();
});

let loginAbort = null;

async function fetchXtream(endpoint, params, serverOverride, opts) {
  const targetServer = serverOverride || currentServer;
  const queryString = new URLSearchParams(params || {}).toString();
  const serverPart = targetServer ? "&server=" + encodeURIComponent(targetServer) : "";
  const url =
    "xtream_proxy.php?endpoint=" + encodeURIComponent(endpoint) + serverPart + (queryString ? "&" + queryString : "");
  const timeoutMs = (opts && opts.timeoutMs) || 45000;
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  loginAbort = ac;
  const timer = ac
    ? setTimeout(() => {
        try {
          ac.abort();
        } catch (e) {}
      }, timeoutMs)
    : null;
  try {
    return await fetch(url, ac ? { signal: ac.signal, cache: "no-store" } : { cache: "no-store" });
  } finally {
    if (timer) clearTimeout(timer);
    if (loginAbort === ac) loginAbort = null;
  }
}

async function checkAccountExpiryFromChannels() {
  if (!channelsData || channelsData.length === 0) return;
  try {
    const firstChannelUrl = channelsData[0].url;
    const urlObj = new URL(firstChannelUrl);
    const segments = urlObj.pathname.split("/").filter((p) => p.length > 0);

    if (segments.length >= 3) {
      const realPassword = segments[segments.length - 2];
      const realUsername = segments[segments.length - 3];
      const realServer = urlObj.origin;

      const res = await fetchXtream("player_api.php", { username: realUsername, password: realPassword }, realServer);
      const data = await res.json();
      if (data && data.user_info) showAccountExpiry(data.user_info);
    }
  } catch (e) {}
}

function finishLogin(user) {
  try {
    dismissSplash(true);
  } catch (e) {}
  if (document.activeElement) document.activeElement.blur();
  window.scrollTo(0, 0);
  showScreen("main");

  const headerUser = document.getElementById("headerUser");
  if (headerUser) headerUser.textContent = user.username;

  if (!user.isM3U && user.info && !(currentServer && currentServer.includes("acortador.vip"))) {
    showAccountExpiry(user.info);
  }

  generateSessionToken();
  startActivityMonitoring();
  if (isTvLayout()) {
    focusTvCategoryColumn();
    updateCursorVisuals();
  }

  prefetchEPG();
}

function showAccountExpiry(info) {
  let expiryText = "";
  let color = "";

  if (!info || !info.exp_date || info.exp_date === "null") {
    expiryText = "";
  } else {
    const expDate = parseInt(info.exp_date, 10);
    if (isNaN(expDate) || expDate === 0) {
      expiryText = "🟢 Ilimitada";
      color = "#4ade80";
    } else {
      const now = Math.floor(Date.now() / 1000);
      const daysLeft = Math.ceil((expDate - now) / 86400);

      if (daysLeft < 0) {
        expiryText = "🔴 Caducada";
        color = "#ef4444";
      } else if (daysLeft <= 5) {
        expiryText = "🟠 " + daysLeft + " días";
        color = "#facc15";
      } else {
        expiryText = "🟢 " + daysLeft + " días";
        color = "#4ade80";
      }
    }
  }

  const pcExpiryEl = document.getElementById("accountExpiryLabel");
  if (pcExpiryEl) {
    pcExpiryEl.textContent = expiryText;
    pcExpiryEl.style.color = color;
  }
  const settingsExpiry = document.getElementById("settingsExpiry");
  if (settingsExpiry) {
    settingsExpiry.textContent = expiryText || "";
    settingsExpiry.style.color = color || "";
  }
}

/********** ACTIVIDAD / HEARTBEAT **********/
function generateSessionToken() {
  const user = currentUser && currentUser.username ? currentUser.username : "user";
  sessionToken = user + "_" + Date.now() + "_" + Math.random().toString(36).slice(2, 11);
}

function startActivityMonitoring() {
  stopActivityMonitoring();
  if (!currentUser || currentUser.isM3U) return;
  if (!sessionToken) generateSessionToken();

  activityInterval = setInterval(() => {
    if (activeConnection) sendActivity();
  }, 15000);

  heartbeatInterval = setInterval(() => {
    sendHeartbeat();
  }, 20000);
}

function stopActivityMonitoring() {
  if (activityInterval) clearInterval(activityInterval);
  if (heartbeatInterval) clearInterval(heartbeatInterval);
  activityInterval = null;
  heartbeatInterval = null;
}

async function sendActivity(action) {
  if (!currentUser || currentUser.isM3U) return;
  try {
    const body = { username: currentUser.username, action: action || "update" };
    if (action !== "stop" && activeConnection) {
      body.channel = activeConnection.channel;
      body.url = video ? video.getAttribute("data-active-url") || video.src : "";
    }
    await fetch("activity_api.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {}
}

async function sendHeartbeat() {
  if (!currentUser || currentUser.isM3U || !sessionToken) return;
  try {
    const res = await fetch("heartbeat.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: sessionToken,
        username: currentUser.username,
        is_playing: !!activeConnection && video && !video.paused,
        current_channel: activeConnection ? activeConnection.channel : null,
      }),
    });
    const data = await res.json();
    if (data.blocked || (data.valid === false && data.message === "Usuario bloqueado")) {
      showToast("Tu usuario ha sido bloqueado");
      doLogout();
      return;
    }
    if (data.stop_playback) {
      nativePlayerStop();
      if (hls) {
        hls.destroy();
        hls = null;
      }
      if (mpegtsPlayer) {
        mpegtsPlayer.destroy();
        mpegtsPlayer = null;
      }
      if (video) video.src = "";
      activeConnection = null;
      showToast("Reproducción detenida por el administrador");
    }
  } catch (e) {}
}

function updateActivity(channel) {
  if (!currentUser || currentUser.isM3U) return;
  activeConnection = {
    user: currentUser.username,
    channel: channel.name,
    startTime: new Date(),
  };
  sendActivity();
}

/********** DESCARGA Y LECTURA DE EPG ASÍNCRONA **********/
function normalizeEpgKey(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)/g, " ")
    .replace(/\b(hd|fhd|uhd|4k|hevc|sd|tv)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

let epgFetchInFlight = null;

function prefetchEPG() {
  if (hasEPG() && Date.now() - epgLoadedAt < 10 * 60 * 1000) return epgFetchInFlight;
  return loadEPG();
}

/**
 * Pide la guía ya digerida a epg_api.php. El XMLTV completo se parsea en el
 * servidor: hacerlo aquí congelaba la interfaz durante segundos.
 */
async function loadEPG() {
  if (epgFetchInFlight) return epgFetchInFlight;
  epgFetchInFlight = (async () => {
    try {
      const res = await fetch(EPG_URL, { cache: "no-store" });
      if (!res.ok) {
        epgLastStatus = "HTTP " + res.status + (res.status === 404 ? " (falta epg_api.php en el servidor)" : "");
        scheduleEpgRetry();
        return false;
      }

      const data = await res.json();
      const ids = data && data.c ? Object.keys(data.c) : [];
      if (!ids.length) {
        epgLastStatus = "vacía, el servidor aún la está generando";
        scheduleEpgRetry();
        return false;
      }

      const index = {};
      ids.forEach((id) => {
        const list = data.c[id];
        if (!list || !list.length) return;
        index[id] = list.map((p) => ({
          startTs: p[0] * 1000,
          stopTs: p[1] * 1000,
          title: p[2] || "Sin título",
        }));
      });

      epgIndex = index;
      epgAliases = data.a || {};
      epgResolvedIds = {};
      epgLoadedAt = Date.now();
      epgRetryIndex = 0;
      epgLastStatus = ids.length + " canales";

      refreshVisibleChannelEPG();
      refreshPlayerEPG();
      renderEpgTimeline();
      scheduleEpgTimers();
      return true;
    } catch (e) {
      epgLastStatus = "error de red o JSON inválido";
      scheduleEpgRetry();
      return false;
    } finally {
      epgFetchInFlight = null;
    }
  })();
  return epgFetchInFlight;
}

/**
 * Generar la guía la primera vez lleva minutos (descarga y parseo del XMLTV),
 * así que el primer intento casi siempre llega en vacío y hay que insistir.
 */
function scheduleEpgRetry() {
  if (epgRetryIndex >= EPG_RETRY_DELAYS.length) return;
  const delay = EPG_RETRY_DELAYS[epgRetryIndex];
  epgRetryIndex++;
  clearTimeout(epgRetryTimer);
  epgRetryTimer = setTimeout(() => {
    loadEPG();
  }, delay);
}

function scheduleEpgTimers() {
  clearInterval(epgRefreshTimer);
  epgRefreshTimer = setInterval(() => {
    refreshVisibleChannelEPG();
    refreshPlayerEPG();
    renderEpgTimeline();
  }, 60 * 1000);

  clearInterval(epgReloadTimer);
  epgReloadTimer = setInterval(() => {
    loadEPG();
  }, 30 * 60 * 1000);
}

function hasEPG() {
  return epgLoadedAt > 0;
}

function resolveEpgChannelId(channel) {
  if (!channel) return "";
  if (Object.prototype.hasOwnProperty.call(epgResolvedIds, channel.id)) {
    return epgResolvedIds[channel.id];
  }

  let found = "";
  const candidates = [channel.tvgId, channel.name, (channel.name || "").replace(/\s+/g, "")];
  for (let i = 0; i < candidates.length && !found; i++) {
    if (candidates[i] && epgIndex[candidates[i]]) {
      found = candidates[i];
      break;
    }
    const key = normalizeEpgKey(candidates[i]);
    if (key && epgAliases[key]) found = epgAliases[key];
  }

  // Último recurso: comparar por trozos del nombre ("La 1 HD" → "la1").
  if (!found) {
    const nameKey = normalizeEpgKey(channel.name);
    if (nameKey && nameKey.length >= 5) {
      const keys = Object.keys(epgAliases);
      for (let i = 0; i < keys.length; i++) {
        if (keys[i].indexOf(nameKey) !== -1 || nameKey.indexOf(keys[i]) !== -1) {
          found = epgAliases[keys[i]];
          break;
        }
      }
    }
  }

  epgResolvedIds[channel.id] = found;
  return found;
}

function getNowNext(channel) {
  const empty = { now: null, next: null };
  if (!hasEPG()) return empty;
  const id = resolveEpgChannelId(channel);
  const list = (id && epgIndex[id]) || [];
  if (!list.length) return empty;
  const now = Date.now();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p.startTs <= now && now < p.stopTs) {
      return { now: p, next: list[i + 1] || null };
    }
    if (p.startTs > now) {
      return { now: null, next: p };
    }
  }
  return empty;
}

function formatEpgLine(prog) {
  if (!prog) return "";
  return formatTime(new Date(prog.startTs)) + " " + prog.title;
}

function channelEpgLabel(channel) {
  const info = getNowNext(channel);
  if (info.now) return formatEpgLine(info.now);
  if (info.next) return formatEpgLine(info.next);
  return "";
}

function refreshPlayerEPG() {
  if (!epgNowEl) return;
  const channel = currentlyPlayingId ? channelById.get(currentlyPlayingId) : null;
  if (!channel) return;

  if (!hasEPG()) {
    epgNowEl.textContent = "Cargando guía...";
    if (epgNextEl) epgNextEl.textContent = "--:--";
    return;
  }

  const info = getNowNext(channel);
  if (info.now) {
    epgNowEl.textContent = formatEpgLine(info.now);
    if (epgNextEl) epgNextEl.textContent = info.next ? formatEpgLine(info.next) : "--:--";
  } else if (info.next) {
    epgNowEl.textContent = "--:--";
    if (epgNextEl) epgNextEl.textContent = formatEpgLine(info.next);
  } else {
    epgNowEl.textContent = "Sin información en la guía";
    if (epgNextEl) epgNextEl.textContent = "--:--";
  }
}

function refreshVisibleChannelEPG() {
  if (!channelsContainer) return;
  channelsContainer.querySelectorAll(".channel-item").forEach((item) => {
    const epgEl = item.querySelector(".channel-epg");
    if (!epgEl) return;
    const channel = channelById.get(item.dataset.id);
    if (!channel) return;
    if (searchQuery && channel.category) {
      epgEl.textContent = displayCategoryName(channel.category);
    } else if (hasEPG()) {
      epgEl.textContent = channelEpgLabel(channel);
    } else {
      epgEl.textContent = "";
    }
    epgEl.hidden = !epgEl.textContent;
  });
}

function formatChannelLiveStats() {
  return "";
}

function refreshVisibleChannelStats() {
  // Player M3U: sin resolución ni chips de lista/calidad en las filas.
}

function formatTime(date) {
  try {
    const d = date instanceof Date ? date : new Date(date);
    if (!d || typeof d.getTime !== "function" || isNaN(d.getTime())) return "--:--";
    const h = d.getHours();
    const m = d.getMinutes();
    return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
  } catch (e) {
    return "--:--";
  }
}

/********** CARGAR Y PARSEAR M3U **********/
/**
 * Solo error de proveedor cuando NO hay canales válidos (lista = un canal-falso).
 * Antes, un nombre con "Expirado"/"Inactivo" tumba toda la lista.
 */
function extractM3UEntries(content) {
  const lines = String(content || "").split(/\r\n|\n|\r/);
  const out = [];
  let pending = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().replace(/^["']|["']$/g, "");
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      if (pending) out.push(pending);
      const nameMatch = line.match(/,(.+)$/);
      pending = { name: nameMatch ? nameMatch[1].trim() : "Canal", url: "" };
      continue;
    }
    if (line.charAt(0) === "#") continue;
    if (pending) {
      pending.url = line;
      out.push(pending);
      pending = null;
    }
  }
  if (pending) out.push(pending);
  return out;
}

function isProviderErrorChannel(name, url) {
  const n = String(name || "").trim();
  const u = String(url || "").trim();
  if (/^error\s*:/i.test(n)) return true;
  if (isStreamUrl(u)) return false;
  if (/^(account|cuenta|usuario|user|subscription|suscripci[oó]n|lista)\b/i.test(n)) return true;
  if (/\b(expired|caducad[ao]|invalid|inactiv[ao]|suspendid[ao]|bloquead[ao])\b/i.test(n) && n.length < 96) {
    return true;
  }
  return false;
}

function detectProviderListError(content) {
  const entries = extractM3UEntries(content);
  if (!entries.length) return "";
  const valid = entries.filter((e) => isStreamUrl(e.url) && !isProviderErrorChannel(e.name, e.url));
  if (valid.length > 0) return "";
  const err = entries.find((e) => isProviderErrorChannel(e.name, e.url));
  if (err) return err.name.replace(/^error\s*:\s*/i, "").trim();
  if (entries.length <= 2) return (entries[0].name || "Lista vacía del proveedor").trim();
  return "";
}

async function loadM3UFromXtream() {
  const response = await fetchXtream(
    "get.php",
    {
      username: currentUser.username,
      password: currentUser.password,
      type: "m3u_plus",
      output: "ts",
    },
    currentServer,
    { timeoutMs: 30000 }
  );
  if (response.status === 401 || response.status === 403) {
    throw new Error("El proveedor rechaza la cuenta: usuario, contraseña o suscripción no válidos");
  }
  const m3uContent = await response.text();
  const trimmed = (m3uContent || "").trim();
  listLoadLog("xtream", "get.php HTTP " + response.status + " · " + trimmed.length + " bytes");
  if (!trimmed || trimmed.charAt(0) === "{" || /<!DOCTYPE|<html/i.test(trimmed)) {
    throw new Error("No se pudo descargar la lista M3U");
  }
  if (!applyListOrKeep(m3uContent)) {
    const providerError = detectProviderListError(trimmed);
    throw new Error(providerError ? "El proveedor responde: " + providerError : "La lista no contiene canales");
  }
  writeListCache(currentUser, m3uContent);
}

function isStreamUrl(line) {
  return /^(https?|rtmp[es]?|rtsps?|udp|rtp):\/\//i.test(line);
}

function parseM3U(content, listMeta) {
  listMeta = listMeta || {};
  const started = Date.now();
  const raw = String(content || "");
  const lines = raw.split(/\r\n|\n|\r/);
  const channels = [];
  const categories = {};
  let currentChannel = null;
  let extinf = 0;
  let skippedNoUrl = 0;
  const skippedBadUrl = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().replace(/^["']|["']$/g, "");
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      if (currentChannel) skippedNoUrl++;
      extinf++;
      const groupMatch = line.match(/group-title="([^"]+)"/i);
      const nameMatch = line.match(/,(.+)$/);
      const tvgIdMatch = line.match(/tvg-id="([^"]+)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const chnoMatch = line.match(/tvg-chno="([^"]+)"/i);
      const safeName = nameMatch ? nameMatch[1].trim() : "Canal";
      const category = groupMatch ? groupMatch[1] : "Sin categoría";
      const tvgId = tvgIdMatch ? tvgIdMatch[1] : "";
      const logo = logoMatch ? logoMatch[1].trim() : "";
      const parsedChno = chnoMatch ? parseInt(chnoMatch[1], 10) : 0;
      const idBase = (tvgId || "") + "|" + category + "|" + safeName + "|" + extinf;
      const stableId = "ch_" + idBase.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
      const channelId =
        listMeta.prefixId && listMeta.listId ? listMeta.listId + "::" + stableId : stableId;
      currentChannel = {
        name: safeName,
        category: category,
        tvgId: tvgId,
        logo: logo,
        chno: parsedChno > 0 ? parsedChno : 0,
        id: channelId,
        listId: listMeta.listId || "",
        listName: listMeta.listName || "",
        qualityHint: extractQualityHint(safeName),
      };
      continue;
    }

    if (line.charAt(0) === "#") continue;

    if (currentChannel && isStreamUrl(line)) {
      currentChannel.url = line;
      channels.push(currentChannel);
      if (!categories[currentChannel.category]) categories[currentChannel.category] = [];
      categories[currentChannel.category].push(currentChannel);
      currentChannel = null;
    } else if (currentChannel) {
      if (skippedBadUrl.length < 12) skippedBadUrl.push(line.slice(0, 180));
      skippedNoUrl++;
      currentChannel = null;
    }
  }
  if (currentChannel) skippedNoUrl++;

  channelsData = channels;
  categoriesData = categories;
  channelById = new Map();
  channels.forEach((ch, i) => {
    if (!ch.chno) ch.chno = i + 1;
    channelById.set(ch.id, ch);
  });
  epgResolvedIds = {};
  lastParseDebug = {
    bytes: raw.length,
    lines: lines.length,
    extinf: extinf,
    parsed: channels.length,
    categories: Object.keys(categories).length,
    skipped: skippedNoUrl,
    skippedSamples: skippedBadUrl,
    ms: Date.now() - started,
    user: currentUser ? currentUser.username : "",
    mode: currentUser && currentUser.isM3U ? "m3u" : "xtream",
  };
}

/********** REGISTRO DE EVENTOS DEL CANAL **********/
const MAX_LOG_ENTRIES = 40;
let playbackLog = [];
let channelStartedAt = 0;

// Las URL de Xtream llevan el usuario y la contraseña dentro. El informe de
// debug está pensado para copiarse y mandarse, así que se ocultan.
function maskCredentials(value) {
  return (
    String(value || "")
      .replace(/([?&](?:username|password|user|pass|token)=)[^&]*/gi, "$1***")
      .replace(/\/(live|movie|series|play|stream|timeshift)\/[^/]+\/[^/]+\//gi, "/$1/***/***/")
      // Red de seguridad para paneles con rutas propias: el patrón
      // .../usuario/clave/12345.ts es común y la contraseña iba en claro en los
      // informes de depuración que el usuario copia y comparte.
      .replace(/\/([^/?#]+)\/([^/?#]+)\/(\d+\.(?:ts|m3u8|mp4|mkv))(?=$|[?#])/gi, "/***/***/$3")
  );
}

function maskUrl(url) {
  let s = String(url || "");
  // stream.php?url=... y el relé HLS (?u= / ?r=) llevan la URL real codificada.
  s = s.replace(/([?&](?:url|u|r)=)([^&]+)/gi, (all, prefix, value) => {
    let inner = value;
    try {
      inner = decodeURIComponent(value);
    } catch (e) {}
    return prefix + maskCredentials(inner);
  });
  return maskCredentials(s);
}

function logPlayback(kind, detail) {
  playbackLog.push({
    at: channelStartedAt ? (Date.now() - channelStartedAt) / 1000 : 0,
    kind: kind,
    detail: detail == null ? "" : String(detail),
  });
  if (playbackLog.length > MAX_LOG_ENTRIES) playbackLog.shift();
  refreshDebugPanel();
  refreshPlayerDebug();
}

function resetPlaybackLog() {
  playbackLog = [];
  channelStartedAt = Date.now();
  refreshDebugPanel();
  refreshPlayerDebug();
}

function formatPlaybackLog() {
  if (!playbackLog.length) return "  (sin eventos todavía)";
  // Lo último arriba: al diagnosticar un fallo interesa lo que acaba de pasar.
  return playbackLog
    .slice()
    .reverse()
    .map((e) => "  +" + e.at.toFixed(1) + "s  " + e.kind + (e.detail ? ": " + e.detail : ""))
    .join("\n");
}

function formatPlayerDebug() {
  const ch = currentChannelRef;
  const parse = lastParseDebug || {};
  const readyNames = ["HAVE_NOTHING", "HAVE_METADATA", "HAVE_CURRENT_DATA", "HAVE_FUTURE_DATA", "HAVE_ENOUGH_DATA"];
  const netNames = ["NETWORK_EMPTY", "NETWORK_IDLE", "NETWORK_LOADING", "NETWORK_NO_SOURCE"];
  const ready = video ? video.readyState : -1;
  const net = video ? video.networkState : -1;
  const mediaErr = describeMediaError();
  const active = video ? video.getAttribute("data-active-url") : "";
  const lines = [
    "lista: " + activeListLabel() + " · " + channelsData.length + " canales",
    "parse: " + (parse.parsed || 0) + " pintados · " + (parse.bytes || 0) + " bytes · " + (parse.extinf || 0) + " EXTINF",
    ch
      ? "canal: " + (ch.name || "-") + " · " + (ch.category || "-")
      : "canal: (ninguno elegido)",
    ch ? "origen: " + maskUrl(ch.url) : "",
    active ? "reproduciendo: " + maskUrl(active) : "",
    isHttpOnHttpsPage(ch && ch.url)
      ? "aviso: origen HTTP en página HTTPS (el navegador lo bloquea si no hay relé)"
      : "",
    "motor: " +
      (nativePlaybackActive
        ? nativePlayerEngine() === "vlc"
          ? "LibVLC"
          : "ExoPlayer"
        : hls
          ? "hls.js"
          : mpegtsPlayer
            ? "mpegts.js"
            : video && video.src
              ? "nativo"
              : "parado"),
    video
      ? "video: ready=" +
        (readyNames[ready] || ready) +
        " · red=" +
        (netNames[net] || net) +
        " · " +
        (video.videoWidth || 0) +
        "x" +
        (video.videoHeight || 0) +
        " · paused=" +
        (video.paused ? "sí" : "no")
      : "",
    mediaErr ? "error <video>: " + mediaErr : "error <video>: (ninguno)",
    "-- eventos (lo último arriba) --",
    formatPlaybackLog(),
  ];
  return lines.filter((line, i) => line || i === 0).join("\n");
}

function refreshPlayerDebug() {
  if (!isStreamBoxDebug()) return;
  const el = document.getElementById("playerDebugOutput");
  if (!el) return;
  el.textContent = formatPlayerDebug();
}

function describeMediaError() {
  if (!video || !video.error) return "";
  const names = {
    1: "MEDIA_ERR_ABORTED (cancelado)",
    2: "MEDIA_ERR_NETWORK (fallo de red)",
    3: "MEDIA_ERR_DECODE (no se pudo decodificar)",
    4: "MEDIA_ERR_SRC_NOT_SUPPORTED (formato o URL no soportados)",
  };
  const code = video.error.code;
  const raw = video.error.message || "";
  let text = (names[code] || "código " + code) + (raw ? " · " + raw : "");
  // Chrome describe este caso con un mensaje interno ilegible, pero siempre
  // significa lo mismo: la conexión se cerró antes de mandar un solo fotograma.
  if (/endOfStream before demuxer initialization/i.test(raw)) {
    text += " → traducido: el proveedor cortó la conexión sin enviar vídeo (canal caído o límite de conexiones de la cuenta)";
  }
  return text;
}

/**
 * Pide los primeros bytes del stream para ver qué contesta el servidor. Es lo
 * que distingue un 403, un 404 o el típico límite de conexiones de un fallo
 * del reproductor. Abre una conexión, así que solo se lanza cuando el canal
 * ya ha fallado del todo o cuando se pide a mano.
 */
let probeRunning = false;
let lastProbeAt = 0;
let playWaitTimer = null;

function armPlayWaitWatchdog() {
  clearTimeout(playWaitTimer);
  playWaitTimer = setTimeout(() => {
    if (startLogged || playbackLooksAlive()) return;
    const spinnerOn = !!(spinner && spinner.style.display !== "none");
    logPlayback(
      "espera",
      (spinnerOn ? "sigue pensando" : "sin imagen") +
        " · readyState " +
        (video ? video.readyState : "-") +
        " · networkState " +
        (video ? video.networkState : "-") +
        (describeMediaError() ? " · " + describeMediaError() : "")
    );
  }, 8000);
}

async function probeStream() {
  const url = currentChannelRef ? currentChannelRef.url : "";
  if (!url) {
    logPlayback("diagnostico", "no hay canal que comprobar");
    return;
  }
  // Consultar mientras se ve bien el canal es contraproducente: abre una
  // segunda conexión y, con cuentas de pocas conexiones, el proveedor tira la
  // emisión en curso para dejar sitio a la nueva.
  if (playbackLooksAlive()) {
    showToast("El canal va bien. Diagnosticar abriría otra conexión y puede cortarlo.", 5000);
    return;
  }
  if (playbackRetryTimer) {
    showToast("Espera: se está reconectando el canal");
    return;
  }
  // Cada consulta abre una conexión con el proveedor y el usuario tiene un
  // número limitado. Ni en paralelo ni en ráfaga.
  if (probeRunning) return;
  if (Date.now() - lastProbeAt < 15000) {
    // Avisar por toast y no por registro: insistir con el botón llenaba el
    // log de rechazos y expulsaba justo los eventos que hacía falta leer.
    showToast("Espera unos segundos entre diagnósticos");
    return;
  }

  probeRunning = true;
  lastProbeAt = Date.now();
  const probeButtons = ["debugProbeBtn", "playerDebugProbeBtn"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  probeButtons.forEach((button) => {
    button.disabled = true;
  });

  const base = window.location.origin + window.location.pathname.replace("index.html", "");
  let target;
  try {
    const href = await signedStreamHref(url);
    target = base + href + (href.indexOf("?") >= 0 ? "&" : "?") + "probe=1";
  } catch (e) {
    logPlayback("diagnostico", "no se pudo firmar la consulta");
    probeRunning = false;
    probeButtons.forEach((button) => {
      button.disabled = false;
    });
    return;
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const cut = setTimeout(() => controller && controller.abort(), 15000);

  try {
    const res = await fetch(target, {
      cache: "no-store",
      signal: controller ? controller.signal : undefined,
    });
    const info = await res.json();

    if (info.error) {
      logPlayback("diagnostico", "el relé rechazó la petición: " + info.error);
    } else if (info.curl) {
      logPlayback("diagnostico", "no se pudo conectar con el proveedor · " + info.curl);
    } else if (!info.status) {
      logPlayback("diagnostico", "el proveedor no contestó nada");
    } else if (info.status >= 400) {
      logPlayback("diagnostico", "el proveedor respondió HTTP " + info.status + (info.sample ? " · " + info.sample : ""));
    } else if (!info.bytes) {
      logPlayback("diagnostico", "HTTP " + info.status + " pero sin datos: el proveedor acepta y no emite (canal caído o límite de conexiones)");
    } else if (!info.ts) {
      logPlayback("diagnostico", "HTTP " + info.status + " · " + (info.type || "sin tipo") + " · llegan " + info.bytes + " bytes que no son TS" + (info.sample ? ": " + info.sample : ""));
    } else {
      logPlayback("diagnostico", "HTTP " + info.status + " · TS correcto · " + info.bytes + " bytes: el origen emite bien ahora mismo");
    }
  } catch (e) {
    logPlayback("diagnostico", "sin respuesta: " + (e && e.name === "AbortError" ? "tiempo agotado" : e && e.message));
  } finally {
    clearTimeout(cut);
    if (controller) {
      try {
        controller.abort();
      } catch (e) {}
    }
    probeRunning = false;
    // Sigue bloqueado durante el enfriamiento para que se vea que no sirve
    // de nada insistir.
    setTimeout(() => {
      ["debugProbeBtn", "playerDebugProbeBtn"].forEach((id) => {
        const b = document.getElementById(id);
        if (b) b.disabled = false;
      });
    }, 15000);
  }
}

// Segundos ya descargados por delante del punto que se está viendo: es el
// colchón real que queda antes de que la imagen se pare.
function getBufferAhead() {
  if (!video || !video.buffered || !video.buffered.length) return 0;
  try {
    // Se mide contra el final del último tramo en vez de buscar el que
    // contiene al cursor: al pausar justo en el borde del directo, el cursor
    // puede quedar unas milésimas fuera y eso daba cero con buffer de sobra.
    return Math.max(0, video.buffered.end(video.buffered.length - 1) - video.currentTime);
  } catch (e) {
    return 0;
  }
}

let lastDroppedFrames = 0;

// Perder fotogramas en bloque no genera ningún evento del navegador, pero se
// ve como tirones. Anotarlo permite distinguirlo de un corte por falta de
// buffer, que es un problema distinto.
function checkDroppedFrames() {
  if (!video || !video.getVideoPlaybackQuality) return;
  try {
    const dropped = video.getVideoPlaybackQuality().droppedVideoFrames;
    if (dropped < lastDroppedFrames) {
      lastDroppedFrames = dropped;
      return;
    }
    if (dropped - lastDroppedFrames >= 25) {
      logPlayback("fotogramas perdidos", dropped - lastDroppedFrames + " de golpe (total " + dropped + ")");
      lastDroppedFrames = dropped;
    }
  } catch (e) {}
}

function getPlaybackStats() {
  if (!video) return "  (sin reproductor)";

  const lines = [];
  const channel = currentlyPlayingId ? channelById.get(currentlyPlayingId) : null;
  lines.push("  canal: " + (channel ? channel.name : "-"));
  if (channel) {
    lines.push("  categoria: " + (channel.category || "-"));
    lines.push("  tvg-id: " + (channel.tvgId || "-"));
    lines.push("  url origen: " + maskUrl(channel.url));
    lines.push("  url activa: " + maskUrl(video.getAttribute("data-active-url")));
  }
  lines.push("  app: v" + appVersion());
  lines.push("  motor: " + (nativePlaybackActive ? (nativePlayerEngine() === "vlc" ? "LibVLC" : "ExoPlayer") : hls ? "hls.js" : mpegtsPlayer ? "mpegts.js" : "nativo"));
  lines.push("  readyState: " + video.readyState + " · networkState: " + video.networkState);
  const mediaError = describeMediaError();
  if (mediaError) lines.push("  error del <video>: " + mediaError);
  lines.push("  resolucion: " + (video.videoWidth || 0) + "x" + (video.videoHeight || 0));

  lines.push("  buffer por delante: " + getBufferAhead().toFixed(1) + "s");

  try {
    if (video.getVideoPlaybackQuality) {
      const q = video.getVideoPlaybackQuality();
      lines.push("  fotogramas: " + q.totalVideoFrames + " (perdidos " + q.droppedVideoFrames + ")");
    }
  } catch (e) {}

  if (hls) {
    try {
      const level = hls.levels && hls.levels[hls.currentLevel];
      if (level) lines.push("  bitrate: " + Math.round(level.bitrate / 1000) + " kbps");
      lines.push("  pistas audio: " + ((hls.audioTracks && hls.audioTracks.length) || 0));
      lines.push("  pistas subs: " + ((hls.subtitleTracks && hls.subtitleTracks.length) || 0));
    } catch (e) {}
  }

  lines.push("  prebuffer: " + (prebufferResult || "no aplicado"));
  lines.push("  cortes en este canal: " + stallCount);
  lines.push("  reintentos: " + playbackRetries);
  lines.push("  buffer configurado: " + getBufferSeconds() + "s");
  lines.push("  ajuste imagen: " + FIT_MODES[getFitIndex()].value);
  lines.push("  chromecast: " + (castReady ? "listo" : "no disponible"));
  return lines.join("\n");
}

function getDebugReport() {
  const d = lastParseDebug || {};
  const catLines = Object.keys(categoriesData)
    .sort()
    .map((name) => "  - " + name + ": " + (categoriesData[name] || []).length)
    .join("\n");
  return [
    "StreamBox debug",
    formatListDebug(),
    "ua: " + (navigator.userAgent || ""),
    "size: " + window.innerWidth + "x" + window.innerHeight,
    "user: " + (d.user || "-") + " (" + (d.mode || "-") + ")",
    "m3u bytes: " + (d.bytes || 0),
    "lineas: " + (d.lines || 0),
    "#EXTINF: " + (d.extinf || 0),
    "canales pintados: " + (d.parsed || 0),
    "categorias: " + (d.categories || 0),
    "extinf sin url: " + (d.skipped || 0),
    "parse ms: " + (d.ms || 0),
    "buffer: " + getBufferSeconds() + "s",
    "epg estado: " + epgLastStatus,
    "epg canales: " + Object.keys(epgIndex).length,
    "epg alias: " + Object.keys(epgAliases).length,
    "epg cargada: " + (epgLoadedAt ? new Date(epgLoadedAt).toLocaleTimeString() : "no"),
    "epg intentos: " + epgRetryIndex,
    "-- eventos del canal (lo mas reciente arriba) --",
    formatPlaybackLog(),
    "-- reproduccion --",
    getPlaybackStats(),
    "muestras url raras:",
    d.skippedSamples && d.skippedSamples.length ? d.skippedSamples.join("\n") : "  (ninguna)",
    "canales por categoria:",
    catLines || "  (vacio)",
  ].join("\n");
}

let debugRefreshTimer = null;

/**
 * El panel flota sobre la interfaz y se puede arrastrar por su cabecera, así
 * que se puede mirar mientras se cambia de canal para ver qué pasa.
 */
function initDebugDrag() {
  const overlay = document.getElementById("debugOverlay");
  const header = document.getElementById("debugHeader");
  if (!overlay || !header) return;

  let drag = null;

  const start = (clientX, clientY) => {
    const rect = overlay.getBoundingClientRect();
    // Se pasa de anclaje derecho a izquierdo para poder moverlo libremente.
    overlay.style.right = "auto";
    overlay.style.left = rect.left + "px";
    overlay.style.top = rect.top + "px";
    overlay.style.width = rect.width + "px";
    drag = { dx: clientX - rect.left, dy: clientY - rect.top, w: rect.width, h: rect.height };
  };

  const move = (clientX, clientY) => {
    if (!drag) return;
    const maxLeft = Math.max(0, window.innerWidth - drag.w);
    const maxTop = Math.max(0, window.innerHeight - 40);
    overlay.style.left = Math.min(maxLeft, Math.max(0, clientX - drag.dx)) + "px";
    overlay.style.top = Math.min(maxTop, Math.max(0, clientY - drag.dy)) + "px";
  };

  header.addEventListener("mousedown", (e) => {
    if (e.target.tagName === "BUTTON") return;
    e.preventDefault();
    start(e.clientX, e.clientY);
  });
  document.addEventListener("mousemove", (e) => {
    if (drag) move(e.clientX, e.clientY);
  });
  document.addEventListener("mouseup", () => {
    drag = null;
  });

  header.addEventListener(
    "touchstart",
    (e) => {
      if (e.target.tagName === "BUTTON" || e.touches.length !== 1) return;
      start(e.touches[0].clientX, e.touches[0].clientY);
    },
    { passive: true }
  );
  header.addEventListener(
    "touchmove",
    (e) => {
      if (!drag || e.touches.length !== 1) return;
      e.preventDefault();
      move(e.touches[0].clientX, e.touches[0].clientY);
    },
    { passive: false }
  );
  header.addEventListener("touchend", () => {
    drag = null;
  });
}

initDebugDrag();
applyDebugUi();
if (isStreamBoxDebug()) {
  refreshListDebug();
  refreshPlayerDebug();
}

function refreshDebugPanel() {
  if (!isStreamBoxDebug()) return;
  const output = document.getElementById("debugOutput");
  const overlay = document.getElementById("debugOverlay");
  if (!output || !overlay || !overlay.classList.contains("is-open")) return;
  output.textContent = getDebugReport();
}

function setDebugOpen(open) {
  const overlay = document.getElementById("debugOverlay");
  const output = document.getElementById("debugOutput");
  if (!overlay || !output) return;
  clearInterval(debugRefreshTimer);
  debugRefreshTimer = null;

  if (open) {
    if (!isStreamBoxDebug()) enableStreamBoxDebug();
    output.textContent = getDebugReport();
    overlay.classList.add("is-open");
    overlay.hidden = false;
    debugRefreshTimer = setInterval(() => {
      output.textContent = getDebugReport();
    }, 1000);
  } else {
    overlay.classList.remove("is-open");
    overlay.hidden = true;
  }
}

function noteDebugZero() {
  debugZeroCount++;
  clearTimeout(debugZeroTimer);
  debugZeroTimer = setTimeout(() => {
    debugZeroCount = 0;
  }, 2500);
  if (debugZeroCount >= 8) {
    debugZeroCount = 0;
    setDebugOpen(true);
    showToast("Modo debug");
  }
}

/********** RENDERIZAR INTERFAZ **********/
const FAV_KEY = "streambox_favorites";
const HIST_KEY = "streambox_history";
const SORT_KEY = "streambox_sort";
const VIEW_KEY = "streambox_channel_view";
/** Solo "1" si el usuario pulsó el botón lista/cuadrícula (no un default automático). */
const VIEW_USER_KEY = "streambox_channel_view_user";
const FAV_NAME = "Favoritos";
const HIST_NAME = "Recientes";
const HIST_MAX = 30;
const STAR_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>';

let searchQuery = "";
let renderToken = 0;
let zapBuffer = "";
let zapTimer = null;

function readIdList(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch (e) {
    return [];
  }
}

function writeIdList(key, ids) {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch (e) {}
}

function getFavorites() {
  return readIdList(FAV_KEY);
}

function isFavorite(id) {
  return getFavorites().indexOf(String(id)) >= 0;
}

function toggleFavorite(channel) {
  if (!channel) return;
  const id = String(channel.id);
  let ids = getFavorites();
  if (ids.indexOf(id) >= 0) ids = ids.filter((x) => x !== id);
  else ids.unshift(id);
  writeIdList(FAV_KEY, ids);
  if (currentCategory === FAV_NAME) {
    const still = getFavorites().some((x) => channelById.has(x));
    renderCategoryButtons(false);
    if (still) selectCategory(FAV_NAME);
    else {
      const names = listCategoryNames();
      if (names[0]) selectCategory(names[0]);
    }
  } else {
    document.querySelectorAll('.fav-btn[data-id="' + CSS.escape(id) + '"]').forEach((btn) => {
      btn.classList.toggle("is-on", isFavorite(id));
    });
    renderCategoryButtons(true);
  }
}

function getHistory() {
  return readIdList(HIST_KEY);
}

function rememberHistory(channel) {
  if (!channel) return;
  const id = String(channel.id);
  const ids = getHistory().filter((x) => x !== id);
  ids.unshift(id);
  writeIdList(HIST_KEY, ids.slice(0, HIST_MAX));
}

function sortMode() {
  return localStorage.getItem(SORT_KEY) === "az" ? "az" : "list";
}

function applySort(channels) {
  if (sortMode() !== "az") return channels.slice();
  return channels.slice().sort((a, b) =>
    displayName(a.name).localeCompare(displayName(b.name), "es", { sensitivity: "base" })
  );
}

function normalizeSearch(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function listCategoryNames() {
  const names = Object.keys(categoriesData).sort();
  const out = [];
  if (isTvLayout() || getFavorites().some((id) => channelById.has(id))) out.push(FAV_NAME);
  if (getHistory().some((id) => channelById.has(id))) out.push(HIST_NAME);
  return out.concat(names);
}

function channelsForCategory(name) {
  if (name === FAV_NAME) return getFavorites().map((id) => channelById.get(id)).filter(Boolean);
  if (name === HIST_NAME) return getHistory().map((id) => channelById.get(id)).filter(Boolean);
  return categoriesData[name] || [];
}

let categoryNamesCache = [];
let categorySelectTimer = null;
let pendingCategoryName = null;

function markCategoryActive(categoryName) {
  if (!categoriesContainer) return;
  const kids = categoriesContainer.children;
  for (let i = 0; i < kids.length; i++) {
    const b = kids[i];
    if (!b || !b.classList) continue;
    b.classList.toggle("active", b.dataset.category === categoryName);
  }
}

/**
 * En TV, al bajar categorías no se recargan los canales en cada flecha
 * (con cientos de categorías eso trababa el mando). Solo se marca el
 * cursor; la lista se pinta al soltar / al entrar en canales.
 */
function scheduleCategorySelect(categoryName, opts) {
  if (!categoryName) return;
  pendingCategoryName = categoryName;
  markCategoryActive(categoryName);
  clearTimeout(categorySelectTimer);
  categorySelectTimer = setTimeout(() => {
    categorySelectTimer = null;
    const name = pendingCategoryName;
    pendingCategoryName = null;
    if (name) selectCategory(name, Object.assign({ keepFocus: true }, opts || {}));
  }, 220);
}

function flushCategorySelect(opts) {
  clearTimeout(categorySelectTimer);
  categorySelectTimer = null;
  const name = pendingCategoryName;
  pendingCategoryName = null;
  if (name) selectCategory(name, opts);
}

function renderCategoryButtons(keepSelection) {
  if (!categoriesContainer) return;
  categoriesContainer.innerHTML = "";
  const names = listCategoryNames();
  categoryNamesCache = names.slice();
  const frag = document.createDocumentFragment();
  names.forEach((catName) => {
    const btn = document.createElement("button");
    btn.className = "category-btn";
    if (catName === FAV_NAME || catName === HIST_NAME) btn.classList.add("is-special");
    btn.dataset.category = catName;
    btn.textContent = displayCategoryName(catName);
    btn.title = catName;
    btn.tabIndex = isTvLayout() ? -1 : 0;
    btn.addEventListener("click", () => {
      const search = document.getElementById("channelSearch");
      if (search) search.value = "";
      searchQuery = "";
      clearTimeout(categorySelectTimer);
      pendingCategoryName = null;
      selectCategory(catName);
      if (isTvLayout()) {
        enterTvChannelsColumn();
        updateCursorVisuals();
      }
    });
    frag.appendChild(btn);
  });
  categoriesContainer.appendChild(frag);
  if (keepSelection) markCategoryActive(currentCategory);
}

function renderCategories() {
  renderCategoryButtons(false);
  const names = listCategoryNames();
  if (currentCategory && names.indexOf(currentCategory) >= 0) selectCategory(currentCategory);
  else if (names.length) selectCategory(names[0]);
}

function updateSortButton() {
  const btn = document.getElementById("sortBtn");
  if (!btn) return;
  const az = sortMode() === "az";
  btn.classList.toggle("is-az", az);
  btn.textContent = az ? "A-Z" : "Lista";
  btn.title = az ? "Orden alfabético. Pulsa para el de la lista." : "Orden de la lista. Pulsa para A-Z.";
}

function selectCategory(categoryName, opts) {
  clearTimeout(categorySelectTimer);
  categorySelectTimer = null;
  pendingCategoryName = null;
  currentCategory = categoryName;
  markCategoryActive(categoryName);

  renderChannels(channelsForCategory(categoryName));
  if (channelColumnTitle) {
    const catLabel = displayCategoryName(categoryName);
    if (activeListId === ALL_LISTS_ID) {
      channelColumnTitle.textContent = catLabel + " · Todas las listas";
    } else {
      const entry = savedLists.find((l) => l.id === activeListId);
      channelColumnTitle.textContent = entry ? catLabel + " · " + entry.name : catLabel;
    }
  }
  if (currentFocus && !(opts && opts.keepFocus)) currentFocus.col = 0;
}

function channelInitials(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2);
  return words[0].charAt(0) + words[1].charAt(0);
}

function buildChannelThumb(channel) {
  const fallback = document.createElement("div");
  fallback.className = "channel-logo-fallback";
  fallback.textContent = channelInitials(displayName(channel.name));
  if (!channel.logo) return fallback;

  const img = document.createElement("img");
  img.className = "channel-logo";
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.alt = "";
  img.addEventListener(
    "error",
    () => {
      if (img.parentNode) img.parentNode.replaceChild(fallback, img);
    },
    { once: true }
  );
  img.src = channel.logo;
  return img;
}

function activateListedChannel(channel, groupItem) {
  if (!channel) return;
  if (groupItem && groupItem.groupKey) rememberGroupQuality(groupItem.groupKey, channel.id);
  const playingThis = String(currentlyPlayingId) === String(channel.id);
  const playingGroup = groupItem && itemContainsChannel(groupItem, currentlyPlayingId);
  if (isTvLayout()) {
    if (playingThis || playingGroup) enterNativeFullscreen();
    else selectChannel(channel);
    return;
  }
  if (playingThis) {
    if (nativePlayerPlugin()) playChannel(channel);
    else toggleFullscreen();
  } else selectChannel(channel);
}

function buildChannelRow(item) {
  const variants = item.variants && item.variants.length ? item.variants : [item];
  const grouped = shouldGroupChannelQualities() && variants.length > 1;
  const playable = grouped ? preferredGroupChannel(item.groupKey, variants) : item;
  const rowId = grouped ? item.groupKey : item.id;

  const channelDiv = document.createElement("div");
  channelDiv.className = "channel-item" + (grouped ? " has-qchips" : "");
  channelDiv.dataset.id = rowId;
  if (grouped) channelDiv.dataset.variantIds = variants.map((v) => v.id).join(" ");

  const chno = document.createElement("span");
  chno.className = "channel-chno";
  chno.textContent = item.chno || playable.chno || "";
  channelDiv.appendChild(chno);

  channelDiv.appendChild(
    buildChannelThumb({
      name: item.groupTitle || item.name,
      logo: item.logo,
    })
  );

  const info = document.createElement("div");
  info.className = "channel-info";
  const nameEl = document.createElement("div");
  nameEl.className = "channel-name";
  nameEl.textContent = grouped
    ? item.groupTitle || channelGroupTitle(item.name)
    : displayName(item.name);
  nameEl.title = grouped ? variants.map((v) => v.name).join(" · ") : item.name;
  info.appendChild(nameEl);

  if (!grouped) {
    const epgEl = document.createElement("div");
    epgEl.className = "channel-epg";
    if (searchQuery && item.category) {
      epgEl.textContent = displayCategoryName(item.category);
    } else if (hasEPG()) {
      epgEl.textContent = channelEpgLabel(playable);
    }
    epgEl.hidden = !epgEl.textContent;
    if (epgEl.textContent) info.appendChild(epgEl);
  }
  channelDiv.appendChild(info);

  const favTarget = playable;
  const favOn = grouped ? variants.some((v) => isFavorite(v.id)) : isFavorite(favTarget.id);
  const favBtn = document.createElement("button");
  favBtn.type = "button";
  favBtn.className = "fav-btn" + (favOn ? " is-on" : "");
  favBtn.dataset.id = favTarget.id;
  favBtn.title = "Favorito";
  favBtn.setAttribute("aria-label", "Marcar favorito");
  if (isTvLayout()) favBtn.tabIndex = -1;
  favBtn.innerHTML = STAR_SVG;
  favBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFavorite(favTarget);
  });
  channelDiv.appendChild(favBtn);

  if (grouped) {
    const chips = document.createElement("div");
    chips.className = "channel-qchips";
    const labels = variantChipLabels(variants);
    const playingId = currentlyPlayingId != null ? String(currentlyPlayingId) : "";
    const playingInGroup = playingId && variants.some((v) => String(v.id) === playingId);
    const preferredId = String(playable.id);
    variants.forEach((variant, i) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "qchip";
      chip.dataset.id = variant.id;
      chip.textContent = labels[i];
      chip.title = variant.name;
      chip.setAttribute("aria-label", labels[i] + " · " + variant.name);
      if (isTvLayout()) chip.tabIndex = -1;
      if (playingInGroup ? String(variant.id) === playingId : String(variant.id) === preferredId) {
        chip.classList.add("is-on");
      }
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        rememberGroupQuality(item.groupKey, variant.id);
        activateListedChannel(variant, item);
      });
      chips.appendChild(chip);
    });
    channelDiv.appendChild(chips);
  } else if (isChannelGrid()) {
    const qHint = qualityChipLabel(item.name) || extractQualityHint(item.name);
    if (qHint) {
      const qEl = document.createElement("span");
      qEl.className = "channel-q";
      qEl.textContent = qHint;
      channelDiv.appendChild(qEl);
    }
  }

  channelDiv.addEventListener("click", () => {
    activateListedChannel(playable, grouped ? item : null);
  });
  if (itemContainsChannel(item, currentlyPlayingId)) channelDiv.classList.add("playing");
  else if (variants.some((v) => String(v.id) === peekLastChannelId())) channelDiv.classList.add("last");

  return channelDiv;
}

function isChannelGrid() {
  return document.body.classList.contains("channels-as-grid");
}

function shouldGroupChannelQualities() {
  return isChannelGrid() && !isTvLayout();
}

function userChoseChannelView() {
  try {
    return localStorage.getItem(VIEW_USER_KEY) === "1";
  } catch (e) {
    return false;
  }
}

function preferredChannelView() {
  // En tele siempre cuadrícula: el modo lista (líneas al 100%) no sirve con mando.
  if (isTvLayout() || document.documentElement.classList.contains("is-native-tv")) {
    return "grid";
  }
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === "grid" || saved === "list") return saved;
  } catch (e) {}
  return "list";
}

function applyChannelView(mode, opts) {
  const grid = mode !== "list";
  document.body.classList.toggle("channels-as-grid", grid);
  try {
    localStorage.setItem(VIEW_KEY, grid ? "grid" : "list");
    if (opts && opts.userChoice) localStorage.setItem(VIEW_USER_KEY, "1");
  } catch (e) {}
  const btn = document.getElementById("viewModeBtn");
  if (btn) {
    btn.classList.toggle("is-grid", grid);
    btn.title = grid ? "Ver en lista" : "Ver en cuadrícula";
    btn.setAttribute("aria-label", btn.title);
    btn.setAttribute("aria-pressed", grid ? "true" : "false");
  }
  if (!(opts && opts.skipPaint)) {
    if (searchQuery) runChannelSearch(searchQuery);
    else {
      virtualList = buildVirtualList(sourceChannelList);
      virtualRange = { start: -1, end: -1, cols: 0 };
      paintVirtualWindow(true);
    }
  }
}

function syncChannelViewForDevice() {
  const want = preferredChannelView();
  const nowGrid = isChannelGrid();
  if ((want === "grid") === nowGrid) {
    // Aun así asegurar clase en tele (por si quedó en lista).
    if (want === "grid") document.body.classList.add("channels-as-grid");
    return;
  }
  applyChannelView(want, {
    skipPaint: !sourceChannelList || !sourceChannelList.length,
  });
}

function initChannelView() {
  applyChannelView(preferredChannelView(), { skipPaint: true });
  const btn = document.getElementById("viewModeBtn");
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = "1";
    btn.addEventListener("click", () => {
      if (isTvLayout() || document.documentElement.classList.contains("is-native-tv")) {
        applyChannelView("grid", { userChoice: false });
        return;
      }
      applyChannelView(isChannelGrid() ? "list" : "grid", { userChoice: true });
    });
  }
}

function channelGridCols() {
  if (!isChannelGrid()) return 1;
  // En tele el WebView a veces miente con el ancho: forzar cuadrícula.
  if (isTvLayout()) return 4;
  const w = window.innerWidth || 1280;
  if (w < 560) return 2;
  if (w < 900) return 3;
  return 4;
}

function channelCardHeight() {
  if (isChannelGrid()) {
    if (document.body.classList.contains("is-tv")) return 184;
    if ((window.innerWidth || 0) < 560) return 168;
    if (document.body.classList.contains("ui-large")) return 180;
    return 168;
  }
  if (document.body.classList.contains("is-tv")) return 64;
  if (document.body.classList.contains("ui-large")) return 72;
  return 64;
}

function channelGridGap() {
  if (isChannelGrid()) return 10;
  return document.body.classList.contains("is-tv") ? 4 : 5;
}

function channelGridRowHeight() {
  return channelCardHeight() + channelGridGap();
}

function bindVirtualScroll() {
  if (!channelsContainer || channelsContainer.dataset.virtual === "1") return;
  channelsContainer.dataset.virtual = "1";
  channelsContainer.addEventListener("scroll", () => paintVirtualWindow(), { passive: true });
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => paintVirtualWindow(true));
    ro.observe(channelsContainer);
  }
}

function buildVirtualList(channels) {
  const src = Array.isArray(channels) ? channels : [];
  const sorted =
    currentCategory === FAV_NAME || currentCategory === HIST_NAME ? src.slice() : applySort(src);
  const list = shouldGroupChannelQualities() ? groupChannelsForGrid(sorted) : sorted;
  if (shouldGroupChannelQualities() && sortMode() === "az") {
    return list.slice().sort((a, b) =>
      String(a.groupTitle || displayName(a.name)).localeCompare(String(b.groupTitle || displayName(b.name)), "es", {
        sensitivity: "base",
      })
    );
  }
  return list;
}

function renderChannels(channels) {
  forceTvShell();
  sourceChannelList = Array.isArray(channels) ? channels.slice() : [];
  virtualList = buildVirtualList(sourceChannelList);
  virtualRange = { start: -1, end: -1, cols: 0 };
  if (!channelsContainer) return;
  bindVirtualScroll();
  channelsContainer.scrollTop = 0;
  paintVirtualWindow(true);
}

function paintVirtualWindow(force) {
  if (!channelsContainer) return;
  const cols = channelGridCols();
  const rowH = channelGridRowHeight();
  const total = virtualList.length;
  const totalRows = Math.ceil(total / cols) || 0;
  const view = Math.max(channelsContainer.clientHeight || 0, 180);
  const startRow = Math.max(0, Math.floor(channelsContainer.scrollTop / rowH) - 3);
  const endRow = Math.min(totalRows, Math.ceil((channelsContainer.scrollTop + view) / rowH) + 3);
  const start = startRow * cols;
  const end = Math.min(total, endRow * cols);
  if (!force && startRow === virtualRange.start && endRow === virtualRange.end && cols === virtualRange.cols) {
    markTvCursor();
    return;
  }
  virtualRange = { start: startRow, end: endRow, cols: cols };

  const frag = document.createDocumentFragment();
  const head = document.createElement("div");
  head.className = "channels-spacer";
  head.style.height = startRow * rowH + "px";
  frag.appendChild(head);
  if (!total && currentCategory === FAV_NAME) {
    const empty = document.createElement("p");
    empty.className = "tv-fav-empty";
    empty.textContent = "Mantén OK sobre un canal para marcarlo como favorito.";
    frag.appendChild(empty);
  }
  const grid = document.createElement("div");
  grid.className = "channels-grid";
  grid.style.setProperty("--channel-cols", String(cols));
  for (let i = start; i < end; i++) grid.appendChild(buildChannelRow(virtualList[i]));
  frag.appendChild(grid);
  const tail = document.createElement("div");
  tail.className = "channels-spacer";
  tail.style.height = Math.max(0, (totalRows - endRow) * rowH) + "px";
  frag.appendChild(tail);
  channelsContainer.innerHTML = "";
  channelsContainer.appendChild(frag);
  markTvCursor();
}

function runChannelSearch(query) {
  searchQuery = String(query || "").trim();
  if (!searchQuery) {
    const names = listCategoryNames();
    if (currentCategory && names.indexOf(currentCategory) >= 0) selectCategory(currentCategory);
    else if (names[0]) selectCategory(names[0]);
    return;
  }
  const needle = normalizeSearch(searchQuery);
  let hits = channelsData.filter(
    (ch) =>
      normalizeSearch(ch.name).indexOf(needle) >= 0 ||
      normalizeSearch(displayName(ch.name)).indexOf(needle) >= 0 ||
      normalizeSearch(ch.category).indexOf(needle) >= 0 ||
      normalizeSearch(displayCategoryName(ch.category)).indexOf(needle) >= 0 ||
      String(ch.chno) === searchQuery
  );
  if (shouldGroupChannelQualities()) hits = expandHitsToGroups(hits);
  document.querySelectorAll(".category-btn").forEach((b) => b.classList.remove("active"));
  renderChannels(hits);
  if (channelColumnTitle) {
    const n = virtualList.length;
    channelColumnTitle.textContent = n === 1 ? "1 resultado" : n + " resultados";
  }
}

function initChannelTools() {
  const search = document.getElementById("channelSearch");
  const sortBtn = document.getElementById("sortBtn");
  updateSortButton();
  if (search) {
    search.addEventListener("input", () => runChannelSearch(search.value));
    search.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        search.value = "";
        runChannelSearch("");
        search.blur();
      }
    });
  }
  if (sortBtn) {
    sortBtn.addEventListener("click", () => {
      localStorage.setItem(SORT_KEY, sortMode() === "az" ? "list" : "az");
      updateSortButton();
      if (searchQuery) runChannelSearch(searchQuery);
      else if (currentCategory) selectCategory(currentCategory);
    });
  }
}

function findChannelByNumber(n) {
  if (!n) return null;
  return channelsData.find((ch) => ch.chno === n) || channelsData[n - 1] || null;
}

function showZap(text) {
  const overlay = document.getElementById("zapOverlay");
  const num = document.getElementById("zapNumber");
  if (num) num.textContent = text;
  if (overlay) overlay.hidden = false;
}

function hideZap() {
  const overlay = document.getElementById("zapOverlay");
  if (overlay) overlay.hidden = true;
}

function commitZap() {
  const n = parseInt(zapBuffer, 10);
  zapBuffer = "";
  hideZap();
  if (!n) return;
  const channel = findChannelByNumber(n);
  if (!channel) {
    showToast("No hay canal " + n);
    return;
  }
  const search = document.getElementById("channelSearch");
  if (search) search.value = "";
  searchQuery = "";
  if (channel.category && categoriesData[channel.category]) selectCategory(channel.category);
  selectChannel(channel);
  const idx = findVirtualIndexByChannelId(channel.id);
  if (idx >= 0) {
    currentFocus.col = 1;
    currentFocus.row = idx;
    ensureTvChannelVisible();
  }
  const el = findChannelRowEl(channel.id);
  if (el) el.scrollIntoView({ block: "nearest" });
}

function noteZapDigit(digit) {
  zapBuffer += digit;
  if (zapBuffer.length > 4) zapBuffer = zapBuffer.slice(-4);
  showZap(zapBuffer);
  clearTimeout(zapTimer);
  zapTimer = setTimeout(commitZap, 1300);
}

/********** MOTOR DE REPRODUCCIÓN **********/
// Cuando el proveedor cierra la emisión, insistir en seguida solo gasta
// conexiones del límite de la cuenta sin darle tiempo a liberar la anterior.
const PLAYBACK_RETRY_DELAYS = [3000, 8000, 15000];
let currentChannelRef = null;
let playbackRetries = 0;
let playbackRetryTimer = null;
let hlsRecoveries = 0;
let stallCount = 0;
let startLogged = false;

function clearPlaybackRetry() {
  clearTimeout(playbackRetryTimer);
  playbackRetryTimer = null;
}

/**
 * En IPTV los cortes son constantes, así que un fallo no debe dejar la pantalla
 * en negro: se reintenta el mismo canal antes de darse por vencido.
 */
/********** PREBÚFER: acumular antes de mostrar imagen **********/
let prebufferTimer = null;
let prebufferActive = false;
let stallRefillActive = false;
let holdIgnorePlay = false;
let lastStallRefillAt = 0;
let prebufferResult = "";
let positionLogged = false;
let hlsTargetDuration = 6;

function getPrebufferTarget() {
  // El ajuste "buffer" del usuario alimenta maxBufferLength de hls/mpegts,
  // no un bloqueo de play() al abrir el canal (eso dejaba la imagen en negro).
  const user = getBufferSeconds();
  if (user <= 0) return 0;
  return Math.min(PREBUFFER_TARGET_MAX, Math.max(PREBUFFER_TARGET_MIN, Math.min(user, PREBUFFER_TARGET_MAX)));
}

function getPrerollNeedSeconds() {
  // Imagen enseguida: como máximo un par de segundos o nada.
  return getPrebufferTarget();
}

function getStallRefillNeedSeconds() {
  // Tras un corte, reanudar con poco; no pausar a llenar 4–6 s otra vez.
  return 1.5;
}

function getBufferedSpan() {
  if (!video || !video.buffered || !video.buffered.length) return 0;
  try {
    return Math.max(0, video.buffered.end(video.buffered.length - 1) - video.buffered.start(0));
  } catch (e) {
    return 0;
  }
}

function getHlsForwardBuffer() {
  try {
    if (!hls) return 0;
    const info = hls.mainForwardBufferInfo;
    if (info && typeof info.len === "number" && isFinite(info.len)) return Math.max(0, info.len);
  } catch (e) {}
  return 0;
}

function getHoldRunway() {
  const ahead = Math.max(getBufferAhead(), getHlsForwardBuffer());
  if (video && video.paused) return Math.max(ahead, getBufferedSpan());
  return ahead;
}

/**
 * En directo no hay "futuro": el colchón es ir N segundos por detrás del vivo.
 * Si el cursor se queda en el filo, el tramo descargado no cuenta como runway.
 */
function parkForRunway(seconds) {
  if (!video || !video.buffered || !video.buffered.length) return;
  try {
    const start = video.buffered.start(0);
    const end = video.buffered.end(video.buffered.length - 1);
    const span = end - start;
    if (span < 0.6) return;
    const want = Math.min(Math.max(seconds, 1), span - 0.15);
    const t = Math.max(start + 0.05, end - want);
    if (Math.abs(video.currentTime - t) > 0.35) video.currentTime = t;
  } catch (e) {}
}

function raiseLiveBufferCap() {
  if (!hls || !hls.config) return;
  try {
    const want = Math.max(getLiveMaxBufferLength(), 60);
    if (!(hls.config.maxBufferLength > want)) hls.config.maxBufferLength = want;
    hls.config.maxMaxBufferLength = Math.max(HLS_MAX_MAX_BUFFER_LENGTH, hls.config.maxBufferLength);
  } catch (e) {}
}

function restoreLiveBufferCap() {
  if (!hls || !hls.config) return;
  try {
    hls.config.maxBufferLength = getLiveMaxBufferLength();
    hls.config.maxMaxBufferLength = HLS_MAX_MAX_BUFFER_LENGTH;
  } catch (e) {}
}

/**
 * Con MSE el tiempo del stream casi nunca empieza en cero: mpegts.js conserva
 * las marcas de tiempo del TS, así que el tramo cargado puede empezar en el
 * segundo 11 mientras el cursor sigue en el 0. El navegador se queda entonces
 * esperando datos para una posición que nunca va a llegar, y la imagen no
 * arranca aunque haya vídeo de sobra descargado.
 *
 * Se llama en cada evento de carga hasta que la reproducción arranca.
 */
function ensureInsideBuffer() {
  if (!video || !video.buffered || !video.buffered.length) return false;
  try {
    const first = video.buffered.start(0);
    const last = video.buffered.end(video.buffered.length - 1);
    if (video.currentTime >= first && video.currentTime <= last) return false;
    if (!positionLogged) {
      positionLogged = true;
      logPlayback("posicion corregida", "el cursor estaba en " + video.currentTime.toFixed(1) + "s y el vídeo empieza en " + first.toFixed(1) + "s");
    }
    video.currentTime = first + 0.05;
    return true;
  } catch (e) {
    return false;
  }
}

function clearPrebuffer() {
  clearTimeout(prebufferTimer);
  prebufferTimer = null;
}

/**
 * Al reanudar tras la pausa, lo acumulado suele quedar en un tramo aparte:
 * el flujo se corta un instante y el navegador crea un segundo rango en vez
 * de alargar el primero. Seguir reproduciendo desde donde estaba obliga a
 * cruzar ese hueco, que es lo que congela la imagen y tira fotogramas.
 */
function jumpOverBufferGap() {
  if (!video || !video.buffered || video.buffered.length < 2) return;
  try {
    const t = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++) {
      const ini = video.buffered.start(i);
      const fin = video.buffered.end(i);
      if (t < ini - 0.1 || t > fin) continue;
      // El hueco solo estorba cuando el cursor ya está pegado al final de su
      // tramo. Saltar antes de tiempo tiraba por la ventana el colchón recién
      // acumulado, porque el tramo nuevo contiene mucho menos que el total.
      if (fin - t > 0.5) return;
      if (i + 1 < video.buffered.length) {
        const siguiente = video.buffered.start(i + 1);
        logPlayback("hueco", "salto de " + (siguiente - t).toFixed(1) + "s al tramo siguiente");
        video.currentTime = siguiente + 0.05;
      }
      return;
    }
  } catch (e) {}
}

function resumeHeldPlayback() {
  if (!video) return;
  holdIgnorePlay = true;
  jumpOverBufferGap();
  const p = video.play();
  if (p) {
    p.then(() => {
      applyAudioBoost(getAudioBoost(), { silent: true });
    })
      .catch((err) => {
        if (err && err.name === "NotAllowedError") showToast("Pulsa ▶ para empezar");
      })
      .finally(() => {
        holdIgnorePlay = false;
      });
  } else {
    holdIgnorePlay = false;
  }
}

function cancelPrebuffer(reason) {
  if (!prebufferActive) return;
  prebufferActive = false;
  clearPrebuffer();
  showVideoSpinner(false);
  if (reason) logPlayback("prebuffer", reason);
}

function cancelStallRefill(reason) {
  if (!stallRefillActive) return;
  stallRefillActive = false;
  clearPrebuffer();
  showVideoSpinner(false);
  if (reason) logPlayback("colchón", reason);
}

function skipPlaybackHold(reason) {
  const holding = prebufferActive || stallRefillActive;
  cancelPrebuffer(reason);
  cancelStallRefill(reason);
  if (!holding) return;
  restoreLiveBufferCap();
  resumeHeldPlayback();
}

function noteHlsTargetDuration(details) {
  try {
    const d = details && Number(details.targetduration);
    if (d && isFinite(d) && d > 0.5 && d < 30) hlsTargetDuration = d;
  } catch (e) {}
}

function holdStillPaused() {
  if (!video || video.paused) return;
  try {
    video.pause();
  } catch (e) {}
}

/**
 * No se llama a play() hasta tener runway real (o agotar el tope). Un sleep
 * fijo con buffer 0 no sirve: se mira video.buffered / hls.mainForwardBufferInfo.
 */
function beginPrebufferFill(channel) {
  clearPrebuffer();
  const need = getPrerollNeedSeconds();
  if (!video || need <= 0) {
    showVideoSpinner(false);
    resumeHeldPlayback();
    return;
  }

  ensureInsideBuffer();
  raiseLiveBufferCap();
  try {
    if (hls && typeof hls.startLoad === "function") hls.startLoad();
  } catch (e) {}

  const heredado = getHoldRunway();
  if (heredado >= need) {
    parkForRunway(need);
    prebufferResult = getHoldRunway().toFixed(1) + "s de " + need + "s (ya venía lleno, sin esperar)";
    logPlayback("prebuffer", prebufferResult);
    showVideoSpinner(false);
    resumeHeldPlayback();
    return;
  }

  prebufferActive = true;
  stallRefillActive = false;
  prebufferResult = "llenando...";
  holdStillPaused();
  parkForRunway(need);

  const startedAt = Date.now();
  const initial = heredado;
  let best = initial;
  let kicked = false;
  const deadline = startedAt + PREBUFFER_MAX_WAIT_MS;

  const finish = (reason) => {
    if (!prebufferActive) return;
    const needNow = getPrerollNeedSeconds() || need;
    prebufferActive = false;
    clearPrebuffer();
    parkForRunway(needNow);
    prebufferResult = getHoldRunway().toFixed(1) + "s de " + needNow + "s (" + reason + ")";
    logPlayback("prebuffer", prebufferResult);
    restoreLiveBufferCap();
    showVideoSpinner(false);
    resumeHeldPlayback();
  };

  const tick = () => {
    if (!prebufferActive) return;
    if (!currentChannelRef || currentChannelRef.id !== channel.id) {
      prebufferActive = false;
      return;
    }

    const needNow = getPrerollNeedSeconds() || need;
    holdStillPaused();
    ensureInsideBuffer();
    parkForRunway(needNow);
    raiseLiveBufferCap();

    const ahead = getHoldRunway();
    if (ahead > best) best = ahead;
    if (ahead >= needNow) return finish("completo");
    if (Date.now() > deadline) {
      return finish(ahead < 0.5 ? "tope sin colchón, se intenta igual" : "tope de espera, se sigue con lo acumulado");
    }

    if (!hls && !mpegtsPlayer && !kicked && Date.now() - startedAt > 1500 && best < 0.3) {
      kicked = true;
      holdIgnorePlay = true;
      const wasMuted = video.muted;
      video.muted = true;
      const p = video.play();
      const restore = () => {
        try {
          if (prebufferActive) video.pause();
        } catch (e) {}
        video.muted = wasMuted;
        holdIgnorePlay = false;
      };
      if (p && p.then) p.then(restore).catch(restore);
      else restore();
    }

    const restante = Math.max(0, deadline - Date.now()) / 1000;
    showVideoSpinner(true, "Colchón " + ahead.toFixed(1) + "s de " + needNow + "s · " + restante.toFixed(0) + "s", true);
    prebufferTimer = setTimeout(tick, 200);
  };

  tick();
}

function beginStallRefill() {
  if (!video || teardownInProgress || nativePlaybackActive) return;
  if (prebufferActive || stallRefillActive) return;
  if (video.paused) return;
  const aheadNow = Math.max(getBufferAhead(), getHlsForwardBuffer());
  if (aheadNow >= STALL_EMPTY_SECONDS) return;
  if (Date.now() - lastStallRefillAt < 3000) return;

  const need = getStallRefillNeedSeconds();
  lastStallRefillAt = Date.now();
  stallRefillActive = true;
  raiseLiveBufferCap();
  try {
    if (hls && typeof hls.startLoad === "function") hls.startLoad();
  } catch (e) {}
  // Sin pausar ni aparcar atrás del vivo: eso era lo que dejaba la imagen parada
  // tras la “precarga”. Solo empujar carga y saltar huecos.
  jumpOverBufferGap();
  ensureInsideBuffer();
  logPlayback("colchón", "corte: recuperar sin pausar (objetivo " + need.toFixed(1) + "s)");

  const startedAt = Date.now();
  const deadline = startedAt + STALL_REFILL_WAIT_MS;

  const finish = (reason) => {
    if (!stallRefillActive) return;
    stallRefillActive = false;
    clearPrebuffer();
    restoreLiveBufferCap();
    showVideoSpinner(false);
    logPlayback("colchón", getHoldRunway().toFixed(1) + "s (" + reason + ")");
    if (video && video.paused) resumeHeldPlayback();
  };

  const tick = () => {
    if (!stallRefillActive) return;
    if (!currentlyPlayingId || teardownInProgress) {
      stallRefillActive = false;
      return;
    }

    jumpOverBufferGap();
    ensureInsideBuffer();
    try {
      if (hls && typeof hls.startLoad === "function") hls.startLoad(-1);
    } catch (e) {}
    if (video.paused) resumeHeldPlayback();

    const ahead = Math.max(getBufferAhead(), getHlsForwardBuffer());
    if (ahead >= need || (video.readyState >= 3 && !video.paused)) return finish("recuperado");
    if (Date.now() > deadline) return finish("tope, se sigue");

    const restante = Math.max(0, deadline - Date.now()) / 1000;
    showVideoSpinner(true, "Recuperando… " + ahead.toFixed(1) + "s · " + restante.toFixed(0) + "s", true);
    prebufferTimer = setTimeout(tick, 250);
  };

  tick();
}

function playbackLooksAlive() {
  // readyState >= 3 significa que hay fotogramas listos para seguir pintando.
  return !!video && !video.paused && !video.ended && video.readyState >= 3;
}

function isMpegtsStackOverflow(errorType, errorDetail, errorInfo) {
  const blob = [errorType, errorDetail, errorInfo && errorInfo.msg, errorInfo && errorInfo.code]
    .filter(Boolean)
    .join(" ");
  return /stack size exceeded/i.test(blob);
}

function handlePlaybackFailure(opts) {
  opts = opts || {};
  if (teardownInProgress || !currentChannelRef) return;
  if (playbackRetryTimer) return;
  if (!opts.forceDestroy && playbackLooksAlive()) return;

  // Un demuxer reventado sigue enganchado al <video> y se come el colchón
  // sin pedir datos nuevos. Hay que destruirlo antes de esperar el reintento.
  stopPlayback();
  showVideoSpinner(false);

  if (playbackRetries >= PLAYBACK_RETRY_DELAYS.length) {
    showToast("No se pudo reproducir el canal");
    logPlayback("abandonado", "agotados los " + PLAYBACK_RETRY_DELAYS.length + " reintentos");
    // Ya no hay stream abierto, así que preguntar al servidor no le quita
    // ninguna conexión al usuario y explica el motivo real del fallo.
    probeStream();
    return;
  }

  const delay = PLAYBACK_RETRY_DELAYS[playbackRetries];
  playbackRetries++;
  showToast("Reconectando (" + playbackRetries + "/" + PLAYBACK_RETRY_DELAYS.length + ")...");
  logPlayback("reintento", playbackRetries + "/" + PLAYBACK_RETRY_DELAYS.length + " en " + delay / 1000 + "s");

  const channel = currentChannelRef;
  clearPlaybackRetry();
  playbackRetryTimer = setTimeout(() => {
    playbackRetryTimer = null;
    if (playbackLooksAlive()) return;
    if (currentChannelRef && currentChannelRef.id === channel.id) startPlayback(channel);
  }, delay);
}

function playChannel(channel) {
  currentChannelRef = channel;
  playbackRetries = 0;
  stallCount = 0;
  // Cada canal empieza con el registro limpio: mezclarlo con el anterior solo
  // estorba al buscar por qué ha fallado este.
  resetPlaybackLog();
  startLogged = false;
  prebufferResult = "";
  positionLogged = false;
  hlsTargetDuration = 6;
  stallRefillActive = false;
  lastStallRefillAt = 0;
  lastDroppedFrames = 0;
  logPlayback("canal", channel.name + " · " + (channel.category || "sin categoría"));
  clearPlaybackRetry();
  rememberLastChannel(channel);
  startPlayback(channel);
  updatePlaybackStatus();
  refreshPlayerDebug();
  armPlayWaitWatchdog();
}

function nativePlayerEngine() {
  // Móvil: ExoPlayer. TV: ExoPlayer, salvo Google Streamer (LibVLC).
  try {
    const n = window.StreamBoxNative;
    if (n && (n.flavor === "mobile" || n.isTv === false)) return "exo";
    if (n && n.googleStreamer) return "vlc";
    if (n && n.flavor === "tv") return n.engine === "vlc" ? "vlc" : "exo";
  } catch (e) {}
  try {
    if (isNativeApp() && !isTvLayout() && nativeTvFlag() !== true) return "exo";
  } catch (e) {}
  return "exo";
}

function getPreferredNativeEngine() {
  return nativePlayerEngine();
}

function setPreferredNativeEngine(engine, opts) {
  const e = nativePlayerEngine();
  try {
    localStorage.setItem(ENGINE_KEY, e);
  } catch (err) {}
  try {
    window.StreamBoxNative = Object.assign({}, window.StreamBoxNative || {}, { engine: e });
  } catch (err) {}
  syncEngineSelects(e);
  return e;
}

function syncEngineSelects(engine) {
  const e = engine || nativePlayerEngine();
  ["engineSelect", "loginEngineSelect"].forEach((id) => {
    const sel = document.getElementById(id);
    if (sel) sel.value = e === "exo" ? "exo" : "vlc";
  });
}

function initNativeEnginePicker() {
  // Sin menú: el <select> no se maneja bien con el mando.
  const e = nativePlayerEngine();
  try {
    localStorage.setItem(ENGINE_KEY, e);
  } catch (err) {}
  try {
    window.StreamBoxNative = Object.assign({}, window.StreamBoxNative || {}, { engine: e });
  } catch (err) {}
  const loginWrap = document.getElementById("loginEngineControl");
  const headerWrap = document.getElementById("engineControl");
  if (loginWrap) loginWrap.hidden = true;
  if (headerWrap) headerWrap.hidden = true;
}

function nativePlayerPlugin() {
  try {
    const cap = window.Capacitor;
    if (!cap) return null;
    const native = typeof cap.isNativePlatform === "function" ? cap.isNativePlatform() : !!cap.isNative;
    if (!native) return null;
    const plugin = cap.Plugins && cap.Plugins.NativePlayer;
    return plugin && typeof plugin.play === "function" ? plugin : null;
  } catch (e) {
    return null;
  }
}

function nativePlayerStop() {
  nativePlaybackActive = false;
  nativeFullscreen = false;
  const plugin = nativePlayerPlugin();
  if (!plugin || typeof plugin.stop !== "function") return;
  try {
    plugin.stop();
  } catch (e) {}
}

function nativeEmbedRect() {
  const wrap = document.querySelector(".video-wrapper");
  const r = wrap ? wrap.getBoundingClientRect() : { left: 0, top: 0, width: 320, height: 180 };
  return {
    left: r.left,
    top: r.top,
    width: Math.max(120, r.width),
    height: Math.max(68, r.height),
    vw: window.innerWidth,
    vh: window.innerHeight,
  };
}

function zapRelativeChannel(delta) {
  const step = Number(delta) || 0;
  if (!step || !virtualList.length) return false;
  let idx = findVirtualIndexByChannelId(currentlyPlayingId);
  if (idx < 0) idx = typeof currentFocus.row === "number" ? currentFocus.row : 0;
  const n = virtualList.length;
  let next = (idx + step) % n;
  if (next < 0) next += n;
  if (next === idx && n < 2) return false;
  const ch = resolvePlayable(virtualList[next]);
  if (!ch) return false;
  currentFocus.col = 1;
  currentFocus.row = next;
  if (isTvLayout()) ensureTvChannelVisible();
  updateCursorVisuals();
  selectChannel(ch);
  try {
    showToast(ch.name || "Canal", 1800);
  } catch (e) {}
  return true;
}

function isChannelZapKey(e) {
  if (!e) return 0;
  const k = e.key || "";
  const c = e.keyCode || 0;
  if (
    k === "ChannelUp" ||
    k === "MediaTrackNext" ||
    k === "MediaNextTrack" ||
    c === 166 ||
    c === 87
  ) {
    return 1;
  }
  if (
    k === "ChannelDown" ||
    k === "MediaTrackPrevious" ||
    k === "MediaPreviousTrack" ||
    c === 167 ||
    c === 88
  ) {
    return -1;
  }
  return 0;
}

function bindNativePlayerEvents() {
  const plugin = nativePlayerPlugin();
  if (!plugin || plugin.__streamboxBound) return;
  plugin.__streamboxBound = true;
  if (typeof plugin.addListener !== "function") return;
  plugin.addListener("nativePlayer", (ev) => {
    if (!ev) return;
    if (typeof ev.fullscreen === "boolean") nativeFullscreen = ev.fullscreen;
    if (ev.engine) {
      try {
        window.StreamBoxNative = Object.assign({}, window.StreamBoxNative || {}, { engine: ev.engine });
      } catch (e) {}
    }
    if (typeof ev.zap === "number" && ev.zap) {
      zapRelativeChannel(ev.zap);
      return;
    }
    if (ev.stopped) {
      nativePlaybackActive = false;
      nativeFullscreen = false;
    }
  });
}

function layoutNativePlayer() {
  if (!nativePlaybackActive || nativeFullscreen) return;
  const plugin = nativePlayerPlugin();
  if (!plugin || typeof plugin.layout !== "function") return;
  plugin.layout(nativeEmbedRect()).catch(() => {});
}

function enterNativeFullscreen() {
  if (nativePlayerPlugin() && (nativePlaybackActive || currentlyPlayingId)) {
    const plugin = nativePlayerPlugin();
    nativeFullscreen = true;
    if (typeof plugin.setFullscreen === "function") {
      plugin.setFullscreen(Object.assign({ fullscreen: true, engine: nativePlayerEngine() }, nativeEmbedRect())).catch(() => {});
      return;
    }
    if (currentChannelRef) startNativePlayback(currentChannelRef, { fullscreen: true });
    return;
  }
  enterFullscreen();
}

function exitNativeFullscreen() {
  if (nativePlayerPlugin() && nativePlaybackActive && nativeFullscreen) {
    const plugin = nativePlayerPlugin();
    nativeFullscreen = false;
    if (typeof plugin.setFullscreen === "function") {
      plugin.setFullscreen(Object.assign({ fullscreen: false }, nativeEmbedRect())).catch(() => {});
      return true;
    }
  }
  if (isFullscreen()) {
    exitFullscreen();
    return true;
  }
  return false;
}

function urlLooksLikeHls(url) {
  const u = String(url || "");
  if (!u) return false;
  if (/\.m3u8(\?|$)/i.test(u) || u.toLowerCase().includes(".m3u8")) return true;
  // Restream sirve HLS en play.php; los segmentos van con &ts=seg_N.ts.
  if (/\/play\.php(?:\?|$)/i.test(u) && !/[?&]ts=/i.test(u)) return true;
  return false;
}

function urlLooksLikeTs(url) {
  const u = String(url || "");
  if (urlLooksLikeHls(u)) return false;
  return /\.ts(\?|$)/i.test(u) || u.toLowerCase().includes(".ts");
}

function xtreamFromM3uUrl(url) {
  try {
    const u = new URL(String(url || "").trim());
    const user = u.searchParams.get("username") || u.searchParams.get("user");
    const pass = u.searchParams.get("password") || u.searchParams.get("pass");
    if (!user || !pass) return null;
    if (!/\/get\.php\b/i.test(u.pathname) && !/[?&]type=m3u/i.test(u.search)) return null;
    return { server: u.origin, username: user, password: pass };
  } catch (e) {
    return null;
  }
}

function urlLooksLikeSingleStream(url) {
  const u = String(url || "").trim();
  if (!u) return false;
  if (/[?&]type=m3u(_plus)?\b/i.test(u)) return false;
  if (/\/get\.php\b/i.test(u)) return false;
  if (/\.m3u(\?|$)/i.test(u) && !/\.m3u8/i.test(u)) return false;
  return urlLooksLikeHls(u) || urlLooksLikeTs(u);
}

function looksLikeHlsMediaPlaylist(text) {
  const t = String(text || "");
  if (!/#EXTM3U/i.test(t)) return false;
  if (!/#EXT-X-TARGETDURATION|#EXT-X-MEDIA-SEQUENCE|#EXT-X-STREAM-INF|#EXT-X-INDEPENDENT-SEGMENTS/i.test(t)) {
    return false;
  }
  if (/group-title="/i.test(t)) return false;
  const entries = extractM3UEntries(t);
  return !entries.some((e) => isStreamUrl(e.url));
}

function adoptSingleStreamChannel(url, name) {
  const label = (name && String(name).trim()) || "Canal directo";
  const ch = {
    name: label,
    category: "Directo",
    tvgId: "",
    logo: "",
    chno: 1,
    id: "ch_direct_" + String(url).replace(/[^a-zA-Z0-9]/g, "_").slice(-48),
    url: url,
    listId: "",
    listName: label,
    qualityHint: extractQualityHint(label),
  };
  channelsData = [ch];
  categoriesData = { Directo: [ch] };
  channelById = new Map([[ch.id, ch]]);
  lastParseDebug = {
    bytes: 0,
    lines: 1,
    extinf: 1,
    parsed: 1,
    categories: 1,
    skipped: 0,
    skippedSamples: [],
    ms: 0,
    user: currentUser ? currentUser.username : "",
    mode: "stream",
  };
  listLoadLog("lista", "es un canal HLS suelto, no un listado · 1 canal");
}

function isHttpOnHttpsPage(url) {
  return location.protocol === "https:" && /^http:\/\//i.test(String(url || ""));
}

function rawQueryParam(qsOrUrl, name) {
  let q = String(qsOrUrl || "");
  try {
    if (/^https?:\/\//i.test(q) || q.charAt(0) === "/" || q.indexOf("?") >= 0) {
      const u = q.indexOf("://") >= 0 || q.charAt(0) === "/" ? new URL(q, location.href) : null;
      q = u ? u.search.slice(1) : q.replace(/^[^?]*\?/, "");
    }
  } catch (e) {
    const i = q.indexOf("?");
    if (i >= 0) q = q.slice(i + 1);
  }
  const parts = String(q || "").replace(/^\?/, "").split("&");
  for (let i = 0; i < parts.length; i++) {
    const pair = parts[i];
    if (!pair) continue;
    const eq = pair.indexOf("=");
    let k = eq < 0 ? pair : pair.slice(0, eq);
    try {
      k = decodeURIComponent(k);
    } catch (e) {}
    if (k !== name) continue;
    const v = eq < 0 ? "" : pair.slice(eq + 1);
    try {
      return decodeURIComponent(v);
    } catch (e) {
      return v;
    }
  }
  return "";
}

function originPlaylistFromProxyUrl(proxyUrl) {
  return rawQueryParam(proxyUrl, "u");
}

function mergeAuthQuery(absHref, originPlaylistUrl) {
  try {
    const abs = new URL(absHref);
    const origin = new URL(originPlaylistUrl);
    const originQ = origin.search ? origin.search.slice(1) : "";
    if (!originQ) return abs.href;
    if (!abs.search) {
      abs.search = origin.search;
      return abs.href;
    }
    const have = {};
    abs.search
      .slice(1)
      .split("&")
      .forEach((p) => {
        const eq = p.indexOf("=");
        const k = (eq < 0 ? p : p.slice(0, eq)).toLowerCase();
        if (k) have[k] = true;
      });
    const extra = [];
    originQ.split("&").forEach((p) => {
      if (!p) return;
      const eq = p.indexOf("=");
      const k = (eq < 0 ? p : p.slice(0, eq)).toLowerCase();
      if (k && !have[k] && /^(user|token|username|password|utc|lutc)$/.test(k)) extra.push(p);
    });
    if (extra.length) abs.search = abs.search + "&" + extra.join("&");
    return abs.href;
  } catch (e) {
    return absHref;
  }
}

function encodeHlsProxyHref(absUrl, refererUrl) {
  let href = "hls_proxy.php?u=" + encodeURIComponent(absUrl);
  if (refererUrl) href += "&r=" + encodeURIComponent(refererUrl);
  return href;
}

function fixUnencodedProxyHref(uri) {
  const t = String(uri || "");
  if (!/hls_proxy\.php\?/i.test(t)) return t;
  const um = t.match(/[?&]u=([^&]*)/);
  if (!um) return t;
  if (/^https?%3A/i.test(um[1])) return t;
  let decoded = um[1];
  try {
    decoded = decodeURIComponent(um[1]);
  } catch (e) {}
  if (!/^https?:\/\//i.test(decoded)) return t;
  const rm = t.match(/[?&]r=([^&]*)/);
  let r = "";
  if (rm) {
    try {
      r = decodeURIComponent(rm[1]);
    } catch (e) {
      r = rm[1];
    }
  }
  return encodeHlsProxyHref(decoded, r);
}

function resolveOriginMediaUrl(uri, originPlaylistUrl) {
  const t = String(uri || "").trim();
  if (!t || !originPlaylistUrl) return t;
  try {
    let rel = t;
    try {
      const parsed = new URL(t, location.href);
      if (parsed.origin === location.origin) {
        rel = (parsed.pathname.split("/").pop() || t).split("?")[0];
        if (parsed.search) rel += parsed.search;
      } else if (/^https?:$/i.test(parsed.protocol)) {
        return mergeAuthQuery(parsed.href, originPlaylistUrl);
      }
    } catch (e) {}
    const abs = new URL(rel, originPlaylistUrl);
    return mergeAuthQuery(abs.href, originPlaylistUrl);
  } catch (e) {
    return t;
  }
}

function wrapOriginMediaUri(uri, originPlaylistUrl) {
  const t = String(uri || "").trim();
  if (!t) return t;
  if (/hls_proxy\.php\?/i.test(t)) return fixUnencodedProxyHref(t);
  const abs = resolveOriginMediaUrl(t, originPlaylistUrl);
  if (!abs || !/^https?:\/\//i.test(abs)) return t;
  return encodeHlsProxyHref(abs, originPlaylistUrl);
}

function rewriteHlsManifest(text, playlistProxyUrl) {
  const originPlaylist = originPlaylistFromProxyUrl(playlistProxyUrl);
  if (!originPlaylist) return text;
  const lines = String(text || "").split(/\r?\n/);
  return lines
    .map((line) => {
      const t = line.trim();
      if (t && t.indexOf('URI="') >= 0) {
        return line.replace(/URI="([^"]+)"/g, (all, uri) => 'URI="' + wrapOriginMediaUri(uri, originPlaylist) + '"');
      }
      if (!t || t.charAt(0) === "#") return line;
      return wrapOriginMediaUri(t, originPlaylist);
    })
    .join("\n");
}

function hlsPayloadPrefix(data, n) {
  n = n || 80;
  if (typeof data === "string") return data.slice(0, n);
  if (!data) return "";
  try {
    const u8 = data.byteLength != null ? new Uint8Array(data, 0, Math.min(n, data.byteLength)) : new Uint8Array(data);
    const take = u8.subarray(0, Math.min(n, u8.length));
    let s = "";
    for (let i = 0; i < take.length; i++) s += String.fromCharCode(take[i]);
    return s;
  } catch (e) {
    return "";
  }
}

function logIfHlsBodyNotTs(data, ctx) {
  const sample = hlsPayloadPrefix(data, 80);
  const trim = String(sample || "").replace(/^\uFEFF/, "").trim();
  if (!trim) return;
  const isList = /^#EXTM3U/i.test(trim);
  const isHtml = trim.charAt(0) === "<" || /^<!doctype/i.test(trim);
  if (!isList && !isHtml) return;
  const safe = maskCredentials(trim.replace(/\s+/g, " ")).slice(0, 80);
  logPlayback(
    "diagnostico",
    "relé devolvió lista/HTML, no TS" + (ctx && ctx.url ? " · " + maskUrl(ctx.url) : "") + ": " + safe
  );
}

function inspectHlsLoaderResponse(response, ctx) {
  if (!response || response.data == null) return;
  const data = response.data;
  const isText = typeof data === "string";
  const looksList = isText ? /#EXTM3U/i.test(data) : /^#EXTM3U/i.test(hlsPayloadPrefix(data, 16).trim());
  const ctxType = ctx && ctx.type;
  const isPlaylistCtx = ctxType === "manifest" || ctxType === "level" || ctxType === "audioTrack" || ctxType === "subtitleTrack";
  if (looksList && (isPlaylistCtx || isText)) {
    let text = isText ? data : hlsPayloadPrefix(data, Math.min(data.byteLength || data.length || 0, 512000));
    if (!isText && data && data.byteLength) {
      try {
        text = new TextDecoder("utf-8").decode(data);
      } catch (e) {}
    }
    const rewritten = rewriteHlsManifest(text, (ctx && ctx.url) || "");
    if (rewritten !== text) response.data = rewritten;
    return;
  }
  if (ctx && (ctx.frag || ctxType === "fragment")) {
    logIfHlsBodyNotTs(data, ctx);
  }
}

function makeHlsProxyLoader() {
  const Base = window.Hls && Hls.DefaultConfig && Hls.DefaultConfig.loader;
  if (!Base) return undefined;
  function HlsProxyLoader(config) {
    const inner = new Base(config);
    const origLoad = inner.load.bind(inner);
    inner.load = function (context, loadConfig, callbacks) {
      const onSuccess = callbacks.onSuccess;
      const wrapped = Object.assign({}, callbacks, {
        onSuccess: function (response, stats, ctx, networkDetails) {
          try {
            inspectHlsLoaderResponse(response, ctx || context);
          } catch (e) {}
          return onSuccess(response, stats, ctx, networkDetails);
        },
      });
      return origLoad(context, loadConfig, wrapped);
    };
    return inner;
  }
  return HlsProxyLoader;
}

function fixHlsLevelFragmentUrls(data) {
  const details = data && data.details;
  if (!details) return;
  const playlistUrl = details.url || "";
  const origin = originPlaylistFromProxyUrl(playlistUrl);
  if (!origin) return;
  const list = [].concat(details.fragments || [], details.parts || []);
  if (details.initSegment) list.push(details.initSegment);
  list.forEach((frag) => {
    if (!frag || !frag.url) return;
    const next = wrapOriginMediaUri(frag.relurl || frag.url, origin);
    if (!next) return;
    frag.relurl = next;
    try {
      frag.url = new URL(next, playlistUrl || location.href).href;
    } catch (e) {
      frag.url = next;
    }
  });
}

function hlsPlayUrl(url) {
  const raw = String(url || "");
  if (!raw) return raw;
  if (nativePlayerPlugin()) return raw;
  if (/hls_proxy\.php\?/i.test(raw)) return raw;
  const rel = "api/hls_proxy.php?u=" + encodeURIComponent(raw);
  try {
    return new URL(rel, window.location.href).href;
  } catch (e) {
    return rel;
  }
}

async function startNativePlayback(channel, opts) {
  const plugin = nativePlayerPlugin();
  if (!plugin) return false;
  bindNativePlayerEvents();
  const gen = ++playGen;
  showVideoSpinner(true, "Abriendo reproductor…");
  stopPlayback({ keepNative: true });
  updateActivity(channel);
  resetTrackSelectors();
  hlsRecoveries = 0;

  const originalUrl = channel.url;
  const isM3u8 = urlLooksLikeHls(originalUrl);
  const isTs = urlLooksLikeTs(originalUrl);
  const currentDomain = window.location.origin + window.location.pathname.replace("index.html", "");

  // ExoPlayer aguanta peor un MPEG-TS crudo (vía stream.php) que HLS.
  // En Xtream .ts y .m3u8 son el mismo canal; HLS evita el aborto nativo.
  let playUrl = originalUrl;
  let mime = "application/x-mpegURL";
  if (isM3u8) {
    playUrl = originalUrl;
    mime = "application/x-mpegURL";
  } else if (isTs) {
    playUrl = originalUrl.replace(/\.ts(\?|$)/i, ".m3u8$1");
    mime = "application/x-mpegURL";
  } else {
    playUrl = currentDomain + (await signedStreamHref(originalUrl));
    mime = "video/mp2t";
  }
  if (gen !== playGen) return true;

  nativeFullscreen = true;
  try {
    const ret = await plugin.play(
      Object.assign(
        {
          url: playUrl,
          title: displayName(channel.name),
          mime: mime,
          fullscreen: true,
          engine: nativePlayerEngine(),
          audioBoost: getAudioBoost(),
        },
        nativeEmbedRect()
      )
    );
    nativePlaybackActive = true;
    if (video) video.setAttribute("data-active-url", playUrl);
    showVideoSpinner(false);
    const engine = (ret && ret.engine) || nativePlayerEngine();
    const label = engine === "vlc" ? "LibVLC" : "ExoPlayer";
    logPlayback("motor", label + " · pantalla completa · " + maskUrl(playUrl));
    requestAnimationFrame(() => layoutNativePlayer());
  } catch (e) {
    nativePlaybackActive = false;
    nativeFullscreen = false;
    showVideoSpinner(false);
    logPlayback("error nativo", String((e && e.message) || e));
    showToast("No se pudo abrir el reproductor nativo");
  }
  return true;
}

function startPlayback(channel) {
  if (nativePlayerPlugin()) {
    startNativePlayback(channel, isTvLayout() ? { fullscreen: true } : null);
    return;
  }
  if (isTvLayout()) enterTheaterMode();
  if (!video) return;
  const gen = ++playGen;
  showVideoSpinner(true);
  stopPlayback();
  updateActivity(channel);
  resetTrackSelectors();
  hlsRecoveries = 0;

  const currentDomain = window.location.origin + window.location.pathname.replace("index.html", "");
  const originalUrl = channel.url;
  const isTs = urlLooksLikeTs(originalUrl);
  const isM3u8 = urlLooksLikeHls(originalUrl);
  const bufferSec = getEngineBufferSeconds();

  let prebufferEnabled = false;

  const tryAutoPlay = () => {
    if (gen !== playGen) return;
    ensureInsideBuffer();
    if (prebufferEnabled && getPrebufferTarget() > 0) {
      beginPrebufferFill(channel);
      return;
    }
    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          applyAudioBoost(getAudioBoost(), { silent: true });
          showVideoSpinner(false);
        })
        .catch((err) => {
        showVideoSpinner(false);
        if (err && err.name === "NotAllowedError") showToast("Pulsa ▶ para empezar");
      });
    } else {
      showVideoSpinner(false);
    }
  };

  const begin = async () => {
    if (gen !== playGen) return;
    const mseSupported =
      !prefersNativeHls() && window.mpegts && mpegts.getFeatureList().mseLivePlayback;

    if (isTs && mseSupported) {
      const proxiedTsUrl = currentDomain + (await signedStreamHref(originalUrl));
      if (gen !== playGen) return;
      video.setAttribute("data-active-url", proxiedTsUrl);
      mpegtsPlayer = mpegts.createPlayer(
        { type: "mse", isLive: true, url: proxiedTsUrl },
        {
          enableWorker: true,
          enableStashBuffer: true,
          stashInitialSize: MPEGTS_STASH_BYTES,
          liveBufferLatencyChasing: false,
          liveBufferLatencyMaxLatency: 40,
          liveBufferLatencyMinRemain: 8,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 30,
        }
      );
      prebufferEnabled = true;
      mpegtsPlayer.attachMediaElement(video);
      mpegtsPlayer.load();
      tryAutoPlay();
      mpegtsPlayer.on(mpegts.Events.ERROR, (errorType, errorDetail, errorInfo) => {
        const info = errorInfo && (errorInfo.msg || errorInfo.code) ? " · " + (errorInfo.code || "") + " " + (errorInfo.msg || "") : "";
        logPlayback("error mpegts", errorType + " / " + errorDetail + info);
        const stack = isMpegtsStackOverflow(errorType, errorDetail, errorInfo);
        if (stack) logPlayback("demuxer", "mpegts se desbordó; se destruye el motor antes de reintentar");
        handlePlaybackFailure({ forceDestroy: stack });
      });
      logPlayback("motor", "mpegts.js · buffer " + bufferSec + "s · " + maskUrl(proxiedTsUrl));
      return;
    }

    if (gen !== playGen) return;
    startPlaybackLegacy(channel, originalUrl, isTs, isM3u8, mseSupported, bufferSec, tryAutoPlay, () => {
      prebufferEnabled = true;
    });
  };

  begin();
}

function startPlaybackLegacy(channel, originalUrl, isTs, isM3u8, mseSupported, bufferSec, tryAutoPlay, enablePrebuffer) {
  if (isTs && !mseSupported) {
    const iosUrl = hlsPlayUrl(originalUrl.replace(/\.ts(\?|$)/i, ".m3u8$1"));
    video.setAttribute("data-active-url", iosUrl);
    enablePrebuffer();
    video.src = iosUrl;
    video.addEventListener("loadedmetadata", tryAutoPlay, { once: true });
    logPlayback("motor", "nativo (sin MSE, .ts convertido a .m3u8) · " + maskUrl(iosUrl));
    return;
  }
  if (isM3u8) {
    const playUrl = hlsPlayUrl(originalUrl);
    if (isHttpOnHttpsPage(originalUrl)) {
      logPlayback("aviso", "el canal es HTTP y la web es HTTPS: sin relé el navegador lo bloquea");
    }
    video.setAttribute("data-active-url", playUrl);
    if (!prefersNativeHls() && window.Hls && Hls.isSupported()) {
      const hlsOpts = {
        enableWorker: true,
        lowLatencyMode: false,
        capLevelToPlayerSize: false,
        startLevel: -1,
        abrEwmaDefaultEstimate: 8000000,
        abrBandWidthFactor: 0.95,
        abrBandWidthUpFactor: 0.7,
        maxBufferLength: getLiveMaxBufferLength(),
        maxMaxBufferLength: HLS_MAX_MAX_BUFFER_LENGTH,
        maxBufferSize: 60 * 1000 * 1000,
        maxBufferHole: 0.8,
        nudgeOffset: 0.1,
        nudgeMaxRetry: 5,
        highBufferWatchdogPeriod: 3,
        liveSyncDurationCount: HLS_LIVE_SYNC_COUNT,
        liveMaxLatencyDurationCount: HLS_LIVE_MAX_LATENCY_COUNT,
        backBufferLength: HLS_BACK_BUFFER_LENGTH,
        manifestLoadingTimeOut: 20000,
        fragLoadingTimeOut: 20000,
      };
      const ProxyLoader = makeHlsProxyLoader();
      if (ProxyLoader) hlsOpts.loader = ProxyLoader;
      hls = new Hls(hlsOpts);
      hls.loadSource(playUrl);
      hls.attachMedia(video);
      logPlayback("motor", "hls.js · vivo " + getLiveMaxBufferLength() + "s · preroll " + getPrerollNeedSeconds() + "s · " + maskUrl(playUrl));
      enablePrebuffer();
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        refreshTrackSelectors();
        try {
          if (hls.autoLevelCapping !== undefined) hls.autoLevelCapping = -1;
          logPlayback("manifiesto", (hls.levels || []).length + " calidades disponibles");
        } catch (e) {
          logPlayback("manifiesto", (hls.levels || []).length + " calidades disponibles");
        }
        tryAutoPlay();
      });
      if (Hls.Events.LEVEL_LOADED) {
        hls.on(Hls.Events.LEVEL_LOADED, (ev, data) => {
          fixHlsLevelFragmentUrls(data);
          noteHlsTargetDuration(data && data.details);
        });
      }
      if (Hls.Events.AUDIO_TRACK_LOADED) {
        hls.on(Hls.Events.AUDIO_TRACK_LOADED, (ev, data) => fixHlsLevelFragmentUrls(data));
      }
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, refreshTrackSelectors);
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, refreshTrackSelectors);
      if (Hls.Events.FRAG_LOADED) {
        hls.on(Hls.Events.FRAG_LOADED, (ev, data) => {
          try {
            logIfHlsBodyNotTs(data && data.payload, { url: data && data.frag && data.frag.url });
          } catch (err) {}
        });
      }
      hls.on(Hls.Events.ERROR, (e, data) => {
        if (!data) return;
        const parts = [data.type, data.details];
        if (data.response && data.response.code) parts.push("HTTP " + data.response.code);
        if (data.reason) parts.push(data.reason);
        if (data.url) parts.push(maskUrl(data.url));
        const code = data.response && data.response.code;
        if (data.details === "fragLoadError" && Number(code) === 403) {
          logPlayback(
            "aviso hls",
            "fragmento 403: el origen rechazó el .ts (token o Referer). " + parts.filter(Boolean).join(" · ")
          );
        } else if (data.details === "fragParsingError") {
          const peek = data.frag && data.frag.url ? " · " + maskUrl(data.frag.url) : "";
          logPlayback(
            data.fatal ? "error hls (grave)" : "aviso hls",
            parts.filter(Boolean).join(" · ") + peek
          );
        } else {
          logPlayback(data.fatal ? "error hls (grave)" : "aviso hls", parts.filter(Boolean).join(" · "));
        }
        if (!data.fatal) {
          if (data.details === "bufferStalledError" || data.details === "bufferSeekOverHole") {
            beginStallRefill();
          }
          return;
        }
        if (hlsRecoveries < 3) {
          hlsRecoveries++;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            try {
              hls.startLoad();
              return;
            } catch (err) {}
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            try {
              hls.recoverMediaError();
              return;
            } catch (err) {}
          }
        }
        handlePlaybackFailure();
      });
    } else {
      enablePrebuffer();
      video.src = playUrl;
      tryAutoPlay();
      logPlayback(
        "motor",
        (prefersNativeHls() ? "nativo (HLS iOS) · preroll · " : "nativo (hls.js no soportado) · ") + maskUrl(playUrl)
      );
    }
    return;
  }
  video.setAttribute("data-active-url", originalUrl);
  video.src = originalUrl;
  tryAutoPlay();
  logPlayback("motor", "nativo (formato no reconocido) · " + maskUrl(originalUrl));
}

/********** ESTADO DEL <video> **********/
if (video) {
  video.preload = "auto";

  video.addEventListener("playing", () => {
    if (prebufferActive || stallRefillActive) return;
    if (playbackRetries > 0) logPlayback("recuperado", "tras " + playbackRetries + " reintento(s)");
    else if (!startLogged) logPlayback("reproduciendo", video.videoWidth + "×" + video.videoHeight);
    startLogged = true;
    playbackRetries = 0;
    hlsRecoveries = 0;
    clearPlaybackRetry();
    showVideoSpinner(false);
  });
  // En directo los microcortes de menos de un segundo son constantes. Tapar el
  // vídeo cada vez hace parecer que va peor de lo que va, así que el aviso solo
  // aparece si la parada dura de verdad.
  video.addEventListener("waiting", () => {
    if (teardownInProgress || prebufferActive || stallRefillActive) return;
    if (video.paused) return;
    stallCount++;
    // Este es el momento en que un hueco entre tramos sí molesta: la
    // reproducción se ha quedado clavada al borde y no puede cruzarlo sola.
    jumpOverBufferGap();
    if (bufferingSpinnerTimer) return;
    bufferingSpinnerTimer = setTimeout(() => {
      if (teardownInProgress || prebufferActive || stallRefillActive) return;
      showVideoSpinner(true);
      // Solo se registran los cortes reales; los de medio segundo son
      // constantes en directo y taparían el resto del registro.
      logPlayback("corte", "nº " + stallCount + " · buffer " + getBufferAhead().toFixed(1) + "s");
      if (Math.max(getBufferAhead(), getHlsForwardBuffer()) < STALL_EMPTY_SECONDS) beginStallRefill();
    }, 900);
  });
  video.addEventListener("canplay", () => {
    if (prebufferActive || stallRefillActive) return;
    clearTimeout(bufferingSpinnerTimer);
    bufferingSpinnerTimer = null;
  });

  // Desglose del arranque: separa lo que tarda la conexión de lo que tarda el
  // decodificador en encontrar un fotograma clave.
  video.addEventListener("loadedmetadata", () => {
    logPlayback("metadatos", "cabecera del stream leída");
    ensureInsideBuffer();
  });
  video.addEventListener("loadeddata", () => {
    logPlayback("primer dato", "listo para decodificar");
    ensureInsideBuffer();
  });
  video.addEventListener("canplay", ensureInsideBuffer);

  // Hasta que arranca de verdad se vigila en cada llegada de datos: el desfase
  // solo se puede corregir cuando ya hay algo en el buffer.
  video.addEventListener("progress", () => {
    if (!startLogged) ensureInsideBuffer();
  });
  // mpegts.js sigue descargando por su cuenta con el vídeo en pausa, pero
  // hls.js se detiene al llegar a maxBufferLength. Durante la pausa interesa
  // dejarlo crecer: es lo que da colchón al reanudar.
  video.addEventListener("pause", () => {
    if (!hls) return;
    try {
      hls.config.maxBufferLength = 300;
      hls.config.maxMaxBufferLength = Math.max(HLS_MAX_MAX_BUFFER_LENGTH, 300);
    } catch (e) {}
  });
  video.addEventListener("play", () => {
    if (holdIgnorePlay) return;
    if (prebufferActive || stallRefillActive) {
      skipPlaybackHold("cancelado por el usuario");
      return;
    }
    restoreLiveBufferCap();
  });

  video.addEventListener("error", () => {
    if (!teardownInProgress) logPlayback("error del <video>", describeMediaError() || "sin detalle");
    handlePlaybackFailure();
  });
  video.addEventListener("ended", () => {
    if (!teardownInProgress) logPlayback("fin del stream", "el servidor cerró la emisión");
    handlePlaybackFailure();
  });
}

/********** ESTADO DE REPRODUCCIÓN SIEMPRE VISIBLE **********/
const statusDot = document.getElementById("statusDot");
const statusBufferText = document.getElementById("statusBufferText");
const statusBarFill = document.getElementById("statusBarFill");
const statusQuality = document.getElementById("statusQuality");
const statusStalls = document.getElementById("statusStalls");

const goLiveBtn = document.getElementById("goLiveBtn");
const stopBtn = document.getElementById("stopBtn");
let channelLiveStats = { id: null, resolution: "", bitrate: "" };

// Sin perseguidor de latencia el retraso podría crecer sin fin tras muchos
// baches, así que hay un tope; por debajo de él el colchón es bienvenido.
const MAX_LIVE_DELAY = 90;
const LIVE_EDGE_MARGIN = 1.5;
// En pausa el origen sigue mandando y el colchón puede crecer sin fin: eso
// gasta la conexión de la cuenta y, al reanudar, deja un retraso enorme.
const MAX_PAUSED_BUFFER_SECONDS = 15 * 60;

function setStatusLevel(level) {
  if (statusDot) statusDot.className = "status-dot " + level;
  if (statusBarFill) statusBarFill.className = level === "is-good" ? "" : level;
}

function goLive() {
  if (!video) return;
  try {
    if (!video.buffered.length) return;
    const end = video.buffered.end(video.buffered.length - 1);
    video.currentTime = Math.max(0, end - LIVE_EDGE_MARGIN);
    if (video.paused) video.play().catch(() => {});
  } catch (e) {}
}

function enforceLiveDelay() {
  if (!video) return;
  const ahead = getBufferAhead();
  if (video.paused) {
    if (ahead > MAX_PAUSED_BUFFER_SECONDS) {
      stopChannel("Colchón de 15 min: se ha parado para no seguir descargando");
    }
    return;
  }
  if (ahead > MAX_LIVE_DELAY) goLive();
}

function stopChannel(reason) {
  if (!currentlyPlayingId && !currentChannelRef) return;
  clearPlaybackRetry();
  currentChannelRef = null;
  currentlyPlayingId = null;
  stopPlayback();
  showVideoSpinner(false);
  sendActivity("stop");
  activeConnection = null;
  document.querySelectorAll(".channel-item").forEach((item) => {
    item.classList.remove("playing");
    item.classList.toggle("last", rowPlaysChannel(item, peekLastChannelId()));
  });
  if (epgNowEl) epgNowEl.textContent = "--:--";
  if (epgNextEl) epgNextEl.textContent = "--:--";
  renderEpgTimeline();
  updatePlaybackStatus();
  logPlayback("parado", reason || "detenido por el usuario, conexión liberada");
  showToast(reason || "Canal detenido");
}

if (goLiveBtn) goLiveBtn.addEventListener("click", goLive);
if (stopBtn) stopBtn.addEventListener("click", stopChannel);

function updatePlaybackStatus() {
  if (!statusBufferText) return;

  if (!currentlyPlayingId) {
    statusBufferText.textContent = "Buffer --";
    if (statusBarFill) statusBarFill.style.width = "0%";
    if (statusQuality) statusQuality.textContent = "Sin canal";
    if (statusStalls) statusStalls.textContent = "";
    if (goLiveBtn) goLiveBtn.hidden = true;
    if (stopBtn) stopBtn.hidden = true;
    setStatusLevel("");
    channelLiveStats = { id: null, resolution: "", bitrate: "" };
    refreshVisibleChannelStats();
    return;
  }

  if (stopBtn) stopBtn.hidden = false;

  const target = getBufferSeconds();
  const ahead = getBufferAhead();
  const ratio = target > 0 ? Math.min(1, ahead / target) : 0;

  statusBufferText.textContent = "Buffer " + ahead.toFixed(1) + " / " + target + " s";
  if (statusBarFill) statusBarFill.style.width = Math.round(ratio * 100) + "%";
  // Por debajo de dos segundos de colchón cualquier bache corta la imagen.
  setStatusLevel(ahead < 2 ? "is-empty" : ratio < 0.35 ? "is-low" : "is-good");

  // Lo acumulado por delante es exactamente lo que se va por detrás del
  // directo, así que sirve de las dos cosas: colchón y retraso.
  if (goLiveBtn) {
    const behind = ahead >= 8;
    goLiveBtn.hidden = !behind;
    if (behind) goLiveBtn.textContent = "Ir al directo (−" + Math.round(ahead) + "s)";
  }

  enforceLiveDelay();
  checkDroppedFrames();

  if (statusQuality) {
    if (nativePlaybackActive) {
      const label = nativePlayerEngine() === "vlc" ? "LibVLC" : "ExoPlayer";
      statusQuality.textContent = label;
      channelLiveStats = { id: currentlyPlayingId, resolution: "", bitrate: label };
    } else {
      const parts = [];
      let resolution = "";
      let bitrate = "";
      if (video && video.videoWidth) {
        resolution = video.videoWidth + "×" + video.videoHeight;
        parts.push(resolution);
      }
      try {
        const level = hls && hls.levels ? hls.levels[hls.currentLevel] : null;
        if (level && level.bitrate) {
          bitrate = Math.round(level.bitrate / 1000) + " kbps";
          parts.push(bitrate);
        }
      } catch (e) {}
      statusQuality.textContent = parts.length ? parts.join(" · ") : "Conectando...";
      channelLiveStats = { id: currentlyPlayingId, resolution: resolution, bitrate: bitrate };
    }
    refreshVisibleChannelStats();
  }

  if (statusStalls) {
    statusStalls.textContent = stallCount === 1 ? "1 corte" : stallCount + " cortes";
  }
  refreshPlayerDebug();
}

setInterval(updatePlaybackStatus, 1000);
updatePlaybackStatus();

/********** ÚLTIMO CANAL **********/
const LAST_CHANNEL_KEY = "streambox_last_channel";

function rememberLastChannel(channel) {
  try {
    localStorage.setItem(LAST_CHANNEL_KEY, JSON.stringify({ id: channel.id, cat: channel.category }));
  } catch (e) {}
}

function peekLastChannelId() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_CHANNEL_KEY) || "null");
    return saved && saved.id ? String(saved.id) : "";
  } catch (e) {
    return "";
  }
}

function selectChannel(channel) {
  if (!channel) return;
  currentlyPlayingId = channel.id;
  rememberHistory(channel);
  const group = virtualList.find((item) => itemContainsChannel(item, channel.id));
  if (group && group.groupKey) rememberGroupQuality(group.groupKey, channel.id);
  renderCategoryButtons(true);
  document.querySelectorAll(".channel-item").forEach((el) => {
    const on = rowPlaysChannel(el, channel.id);
    el.classList.toggle("playing", on);
    el.classList.remove("last");
    el.querySelectorAll(".qchip").forEach((chip) => {
      chip.classList.toggle("is-on", chip.dataset.id === String(channel.id));
    });
  });
  playChannel(channel);
  refreshPlayerEPG();
  renderEpgTimeline();
  if (isTvLayout()) requestAnimationFrame(() => layoutNativePlayer());
}

function restoreLastChannel() {
  // Solo deja vista la categoría y el canal de la última sesión. Arrancar el
  // stream aquí gastaba una conexión del proveedor (y minutos de espera) en
  // un canal que a menudo ni siquiera se llega a ver.
  try {
    const raw = localStorage.getItem(LAST_CHANNEL_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw);
    const channel = saved && saved.id ? channelById.get(saved.id) : null;
    if (!channel) return false;

    const category = saved.cat && categoriesData[saved.cat] ? saved.cat : channel.category;
    if (category && categoriesData[category]) selectCategory(category);

    const el = findChannelRowEl(channel.id);
    const idx = findVirtualIndexByChannelId(channel.id);
    if (idx >= 0) {
      currentFocus.col = 1;
      currentFocus.row = idx;
      if (isTvLayout()) ensureTvChannelVisible();
      updateCursorVisuals();
    }
    const marked = findChannelRowEl(channel.id) || el;
    if (marked) {
      marked.classList.add("last");
      marked.scrollIntoView({ block: "nearest" });
    }
    return true;
  } catch (e) {
    return false;
  }
}

/********** PANTALLA COMPLETA / MODO TEATRO **********/
function isOsFullscreen() {
  return !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    (video && video.webkitDisplayingFullscreen)
  );
}

function isTheaterMode() {
  return document.body.classList.contains("player-theater");
}

function isFullscreen() {
  return isOsFullscreen() || isTheaterMode();
}

function enterTheaterMode() {
  document.body.classList.add("player-theater");
  try {
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
    else if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
  } catch (e) {}
  syncTheaterButtons();
  try {
    layoutNativePlayer();
  } catch (e) {}
}

function exitTheaterMode() {
  document.body.classList.remove("player-theater");
  syncTheaterButtons();
  try {
    layoutNativePlayer();
  } catch (e) {}
}

function toggleTheaterMode() {
  if (isTheaterMode()) exitTheaterMode();
  else enterTheaterMode();
}

function enterFullscreen() {
  // Móvil: pantalla completa del sistema. PC: modo teatro (100% ancho, como YouTube).
  if (document.body.classList.contains("is-mobile")) {
    if (!video) return;
    const target = document.querySelector(".video-wrapper") || video.parentElement || video;
    try {
      if (target.requestFullscreen) target.requestFullscreen();
      else if (target.webkitRequestFullscreen) target.webkitRequestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else enterTheaterMode();
    } catch (e) {
      enterTheaterMode();
    }
    return;
  }
  enterTheaterMode();
}

function exitFullscreen() {
  exitTheaterMode();
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      else if (video && video.webkitExitFullscreen) video.webkitExitFullscreen();
    }
  } catch (e) {}
}

function toggleFullscreen() {
  if (isFullscreen()) exitFullscreen();
  else enterFullscreen();
}

function syncTheaterButtons() {
  const on = isTheaterMode();
  ["fullscreenBtn", "playerFsBtn"].forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.classList.toggle("is-on", on);
    btn.title = on ? "Salir del visor ancho" : "Visor al 100% de ancho";
    btn.setAttribute("aria-label", btn.title);
  });
}

document.addEventListener("fullscreenchange", syncTheaterButtons);
document.addEventListener("webkitfullscreenchange", syncTheaterButtons);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && isTheaterMode()) {
    exitTheaterMode();
  }
});

function bindFullscreenButtons() {
  const go = (ev) => {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    toggleTheaterMode();
  };
  const headerBtn = document.getElementById("fullscreenBtn");
  const playerBtn = document.getElementById("playerFsBtn");
  if (headerBtn && !headerBtn.dataset.bound) {
    headerBtn.dataset.bound = "1";
    headerBtn.addEventListener("click", go);
  }
  if (playerBtn && !playerBtn.dataset.bound) {
    playerBtn.dataset.bound = "1";
    playerBtn.addEventListener("click", go);
  }
  syncTheaterButtons();
}

// Girar el móvil a horizontal entra a pantalla completa. Algunos navegadores
// exigen un gesto del usuario y lo rechazan; por eso va en try/catch silencioso.
function handleOrientationChange() {
  if (!document.body.classList.contains("is-mobile")) return;
  const landscape = window.matchMedia("(orientation: landscape)").matches;
  if (landscape && currentlyPlayingId && !isOsFullscreen()) enterFullscreen();
  else if (!landscape && isOsFullscreen()) exitFullscreen();
}

window.addEventListener("orientationchange", () => setTimeout(handleOrientationChange, 250));

/********** SALTO EN EL TIEMPO **********/
function seekBy(seconds) {
  if (!video) return false;
  try {
    if (!video.seekable || !video.seekable.length) return false;
    const start = video.seekable.start(0);
    const end = video.seekable.end(video.seekable.length - 1);
    if (end - start < 5) return false;
    video.currentTime = Math.min(end, Math.max(start, video.currentTime + seconds));
    showToast((seconds > 0 ? "+" : "") + seconds + "s");
    return true;
  } catch (e) {
    return false;
  }
}

const displayBtn = document.getElementById("displayBtn");
if (displayBtn) displayBtn.addEventListener("click", cycleUiMode);

/********** PISTAS DE AUDIO Y SUBTÍTULOS **********/
const audioTrackWrap = document.getElementById("audioTrackWrap");
const audioTrackSelect = document.getElementById("audioTrackSelect");
const subtitleTrackWrap = document.getElementById("subtitleTrackWrap");
const subtitleTrackSelect = document.getElementById("subtitleTrackSelect");

function resetTrackSelectors() {
  if (audioTrackWrap) audioTrackWrap.hidden = true;
  if (subtitleTrackWrap) subtitleTrackWrap.hidden = true;
  if (audioTrackSelect) audioTrackSelect.innerHTML = "";
  if (subtitleTrackSelect) subtitleTrackSelect.innerHTML = "";
}

function trackLabel(track, index) {
  return track.name || track.label || track.lang || track.language || "Pista " + (index + 1);
}

function fillSelect(select, options, selectedValue) {
  if (!select) return;
  select.innerHTML = "";
  options.forEach((opt) => {
    const el = document.createElement("option");
    el.value = String(opt.value);
    el.textContent = opt.label;
    if (String(opt.value) === String(selectedValue)) el.selected = true;
    select.appendChild(el);
  });
}

function refreshTrackSelectors() {
  if (hls && hls.audioTracks && hls.audioTracks.length > 1) {
    fillSelect(
      audioTrackSelect,
      hls.audioTracks.map((t, i) => ({ value: i, label: trackLabel(t, i) })),
      hls.audioTrack
    );
    if (audioTrackWrap) audioTrackWrap.hidden = false;
  } else if (audioTrackWrap) {
    audioTrackWrap.hidden = true;
  }

  const subs = (hls && hls.subtitleTracks) || [];
  if (subs.length) {
    const options = [{ value: -1, label: "Desactivados" }].concat(
      subs.map((t, i) => ({ value: i, label: trackLabel(t, i) }))
    );
    fillSelect(subtitleTrackSelect, options, hls.subtitleTrack);
    if (subtitleTrackWrap) subtitleTrackWrap.hidden = false;
  } else if (subtitleTrackWrap) {
    subtitleTrackWrap.hidden = true;
  }
}

if (audioTrackSelect) {
  audioTrackSelect.addEventListener("change", () => {
    if (hls) hls.audioTrack = parseInt(audioTrackSelect.value, 10);
  });
}
if (subtitleTrackSelect) {
  subtitleTrackSelect.addEventListener("change", () => {
    if (hls) hls.subtitleTrack = parseInt(subtitleTrackSelect.value, 10);
  });
}

/********** PICTURE-IN-PICTURE Y AIRPLAY **********/
const pipBtn = document.getElementById("pipBtn");

async function enterPictureInPicture() {
  if (isTvChrome()) {
    showToast("Picture-in-Picture no está en la TV");
    return;
  }
  try {
    const plugin = nativePlayerPlugin();
    if (plugin && typeof plugin.enterPip === "function") {
      await plugin.enterPip();
      return;
    }
  } catch (e) {}
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return;
    }
    if (video && document.pictureInPictureEnabled) {
      await video.requestPictureInPicture();
      return;
    }
  } catch (e) {}
  showToast("Picture-in-Picture no disponible");
}

if (pipBtn && !isTvChrome()) {
  const canHtmlPip = !!(video && document.pictureInPictureEnabled);
  if (canHtmlPip || isNativeApp()) pipBtn.hidden = false;
  pipBtn.addEventListener("click", () => {
    enterPictureInPicture();
  });
}

const airplayBtn = document.getElementById("airplayBtn");
if (airplayBtn && video) {
  const canAirPlay =
    typeof video.webkitShowPlaybackTargetPicker === "function" || !!window.WebKitPlaybackTargetAvailabilityEvent;
  if (document.body.classList.contains("is-ios") && canAirPlay) airplayBtn.hidden = false;
  if (window.WebKitPlaybackTargetAvailabilityEvent) {
    video.addEventListener("webkitplaybacktargetavailabilitychanged", (e) => {
      if (document.body.classList.contains("is-ios")) {
        airplayBtn.hidden = false;
        return;
      }
      airplayBtn.hidden = e.availability !== "available";
    });
  }
  airplayBtn.addEventListener("click", () => {
    try {
      if (typeof video.webkitShowPlaybackTargetPicker === "function") video.webkitShowPlaybackTargetPicker();
      else showToast("AirPlay no está disponible en este navegador");
    } catch (err) {
      showToast("AirPlay no está disponible en este navegador");
    }
  });
}

/********** CHROMECAST **********/
const castButton = document.getElementById("castButton");
let castReady = false;

function setupCast() {
  if (isTvChrome() || document.body.classList.contains("is-ios")) {
    if (castButton) castButton.hidden = true;
    return false;
  }
  if (castReady) return true;
  if (!window.cast || !window.cast.framework || !window.chrome || !chrome.cast) return false;
  try {
    cast.framework.CastContext.getInstance().setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
    });
    castReady = true;
    if (castButton) castButton.hidden = false;
    return true;
  } catch (e) {
    return false;
  }
}

if (castButton && document.body.classList.contains("is-ios")) {
  castButton.hidden = true;
}

window.__onGCastApiAvailable = function (isAvailable) {
  if (isAvailable) setupCast();
};

// El script de Google puede haberse cargado antes que este archivo, en cuyo
// caso el callback de arriba ya no se llama: se comprueba unas cuantas veces.
let castChecks = 0;
const castPoll = setInterval(() => {
  castChecks++;
  if (setupCast() || castChecks > 20) clearInterval(castPoll);
}, 500);

function castCurrentChannel() {
  if (!setupCast()) {
    showToast(
      document.body.classList.contains("is-ios")
        ? "Chromecast no está disponible en Safari de iPhone; usa AirPlay o Chrome"
        : "Chromecast no disponible en este navegador"
    );
    return;
  }
  const url = video ? video.getAttribute("data-active-url") : "";
  if (!url) {
    showToast("Elige un canal antes de enviarlo");
    return;
  }

  const context = cast.framework.CastContext.getInstance();
  context
    .requestSession()
    .then(() => {
      const session = context.getCurrentSession();
      if (!session) throw new Error("sin sesión");

      const isHls = urlLooksLikeHls(url);
      const mediaInfo = new chrome.cast.media.MediaInfo(url, isHls ? "application/x-mpegURL" : "video/mp2t");
      mediaInfo.streamType = chrome.cast.media.StreamType.LIVE;
      const channel = currentlyPlayingId ? channelById.get(currentlyPlayingId) : null;
      const metadata = new chrome.cast.media.GenericMediaMetadata();
      metadata.title = channel ? channel.name : "StreamBox IPTV";
      mediaInfo.metadata = metadata;

      return session.loadMedia(new chrome.cast.media.LoadRequest(mediaInfo));
    })
    .then(() => showToast("Enviado a Chromecast"))
    .catch(() => showToast("No se pudo enviar a Chromecast"));
}

if (castButton) castButton.addEventListener("click", castCurrentChannel);

/********** PARRILLA EPG BAJO EL VÍDEO **********/
let epgOpenStartTs = 0;

function renderEpgTimeline() {
  const box = document.getElementById("epgTimeline");
  const title = document.getElementById("epgTimelineTitle");
  if (!box) return;

  const setEmpty = (message) => {
    box.innerHTML = "";
    const p = document.createElement("div");
    p.className = "epg-timeline-empty";
    p.textContent = message;
    box.appendChild(p);
  };

  const channel = currentlyPlayingId ? channelById.get(currentlyPlayingId) : null;
  if (title) title.textContent = channel ? "Guía · " + displayName(channel.name) : "Guía del canal";
  if (title && channel) title.title = channel.name;

  if (!channel) return setEmpty("Elige un canal para ver su guía.");
  if (!hasEPG()) return setEmpty("Cargando guía...");

  const id = resolveEpgChannelId(channel);
  const list = (id && epgIndex[id]) || [];
  if (!list.length) return setEmpty("Sin guía para este canal.");

  box.innerHTML = "";
  const now = Date.now();
  let nowSlot = null;

  list.forEach((p) => {
    const slot = document.createElement("div");
    slot.className = "epg-slot";
    slot.dataset.start = String(p.startTs);

    const minutes = Math.max(10, Math.round((p.stopTs - p.startTs) / 60000));
    slot.style.width = Math.min(280, Math.max(90, minutes * 3)) + "px";
    if (p.stopTs <= now) slot.classList.add("is-past");

    const time = document.createElement("div");
    time.className = "epg-slot-time";
    time.textContent = formatTime(new Date(p.startTs)) + " - " + formatTime(new Date(p.stopTs));

    const name = document.createElement("div");
    name.className = "epg-slot-title";
    name.textContent = p.title;
    name.title = p.title;

    slot.appendChild(time);
    slot.appendChild(name);

    const isNow = p.startTs <= now && now < p.stopTs;
    if (isNow) {
      slot.classList.add("is-now");
      slot.style.width = Math.min(380, Math.max(168, minutes * 3.6)) + "px";
      const progress = document.createElement("div");
      progress.className = "epg-slot-progress";
      progress.style.width = Math.round(((now - p.startTs) / (p.stopTs - p.startTs)) * 100) + "%";
      slot.appendChild(progress);
      nowSlot = slot;
    } else if (epgOpenStartTs && p.startTs === epgOpenStartTs) {
      slot.classList.add("is-open");
      slot.style.width = Math.min(380, Math.max(180, minutes * 3.4)) + "px";
    }

    slot.addEventListener("click", () => {
      if (slot.classList.contains("is-now")) {
        box.querySelectorAll(".epg-slot.is-open").forEach((el) => el.classList.remove("is-open"));
        epgOpenStartTs = 0;
        return;
      }
      const wasOpen = slot.classList.contains("is-open");
      box.querySelectorAll(".epg-slot.is-open").forEach((el) => el.classList.remove("is-open"));
      if (wasOpen) {
        epgOpenStartTs = 0;
      } else {
        slot.classList.add("is-open");
        epgOpenStartTs = p.startTs;
        slot.style.width = Math.min(380, Math.max(180, minutes * 3.4)) + "px";
      }
    });

    box.appendChild(slot);
  });

  // scrollIntoView movería también la página, así que se ajusta el scroll
  // horizontal de la propia parrilla.
  if (nowSlot) box.scrollLeft = Math.max(0, nowSlot.offsetLeft - box.offsetLeft - 8);
}

/********** GESTOS TÁCTILES: brillo a la izquierda, volumen a la derecha **********/
const BRIGHTNESS_KEY = "streambox_brightness";
const BRIGHTNESS_MIN = 0.25;
const BRIGHTNESS_MAX = 1.6;
const GESTURE_THRESHOLD = 10;

const videoWrapper = document.querySelector(".video-wrapper");
const gestureHint = document.getElementById("gestureHint");
const gestureIcon = document.getElementById("gestureIcon");
const gestureFill = document.getElementById("gestureFill");
const gestureValue = document.getElementById("gestureValue");

let gesture = null;
let gestureHideTimer = null;
let volumeLockWarned = false;
let lastTapAt = 0;
let lastTapX = 0;

// Doble toque: laterales para saltar, centro para pantalla completa.
function handleDoubleTap(clientX) {
  if (!videoWrapper) return;
  const rect = videoWrapper.getBoundingClientRect();
  if (!rect.width) return;
  const rel = (clientX - rect.left) / rect.width;

  if (rel < 0.33) {
    if (!seekBy(-15)) showToast("El directo no permite retroceder");
  } else if (rel > 0.67) {
    if (!seekBy(15)) showToast("El directo no permite avanzar");
  } else {
    toggleFullscreen();
  }
}

function getBrightness() {
  const stored = parseFloat(localStorage.getItem(BRIGHTNESS_KEY));
  if (isNaN(stored)) return 1;
  return Math.min(BRIGHTNESS_MAX, Math.max(BRIGHTNESS_MIN, stored));
}

function applyBrightness(value) {
  const v = Math.min(BRIGHTNESS_MAX, Math.max(BRIGHTNESS_MIN, value));
  // El navegador no puede tocar el brillo real de la pantalla, así que se
  // simula con un filtro sobre el vídeo.
  if (video) video.style.filter = v === 1 ? "" : "brightness(" + v.toFixed(2) + ")";
  localStorage.setItem(BRIGHTNESS_KEY, String(v));
  return v;
}

function showGestureHint(icon, ratio) {
  if (!gestureHint) return;
  const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  if (gestureIcon) gestureIcon.textContent = icon;
  if (gestureFill) gestureFill.style.width = pct + "%";
  if (gestureValue) gestureValue.textContent = pct + "%";
  gestureHint.hidden = false;
  gestureHint.classList.add("is-visible");
  clearTimeout(gestureHideTimer);
}

function hideGestureHint(delay) {
  clearTimeout(gestureHideTimer);
  gestureHideTimer = setTimeout(() => {
    if (!gestureHint) return;
    gestureHint.classList.remove("is-visible");
    gestureHint.hidden = true;
  }, delay || 700);
}

function initPlayerGestures() {
  if (!videoWrapper || !video) return;

  videoWrapper.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) {
        gesture = null;
        return;
      }
      const touch = e.touches[0];
      const rect = videoWrapper.getBoundingClientRect();
      if (!rect.height) return;

      gesture = {
        x: touch.clientX,
        y: touch.clientY,
        height: rect.height,
        side: touch.clientX - rect.left < rect.width / 2 ? "brightness" : "volume",
        startBrightness: getBrightness(),
        startVolume: softVolume,
        active: false,
      };
    },
    { passive: true }
  );

  videoWrapper.addEventListener(
    "touchmove",
    (e) => {
      if (!gesture || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - gesture.x;
      const dy = gesture.y - touch.clientY;

      // Solo se captura el gesto si es claramente vertical; así los toques y la
      // barra de controles nativa siguen funcionando.
      if (!gesture.active) {
        if (Math.abs(dy) < GESTURE_THRESHOLD || Math.abs(dy) <= Math.abs(dx)) return;
        gesture.active = true;
      }

      e.preventDefault();
      const ratio = dy / gesture.height;

      if (gesture.side === "brightness") {
        const range = BRIGHTNESS_MAX - BRIGHTNESS_MIN;
        const next = applyBrightness(gesture.startBrightness + ratio * range);
        showGestureHint("☀", (next - BRIGHTNESS_MIN) / range);
        return;
      }

      const target = Math.min(1, Math.max(0, gesture.startVolume + ratio));
      applySoftVolume(target);
      ensureAudioBoostGraph();
      if (audioBoostCtx && audioBoostCtx.state === "suspended") audioBoostCtx.resume().catch(() => {});

      const applied = video ? video.volume : softVolume;
      const native = !!(nativePlayerPlugin() && typeof nativePlayerPlugin().setVolume === "function");
      if (!native && !audioBoostGain && Math.abs(applied - target) > 0.05) {
        if (!volumeLockWarned) {
          volumeLockWarned = true;
          showToast("En iPhone el volumen se cambia con los botones del aparato");
        }
        hideGestureHint(0);
        return;
      }

      showGestureHint(softVolume <= 0.001 ? "🔇" : "🔊", softVolume);
    },
    { passive: false }
  );

  const onTouchEnd = (e) => {
    const start = gesture;
    const wasSwipe = !!(start && start.active);
    gesture = null;

    if (wasSwipe) {
      hideGestureHint(700);
      return;
    }
    if (!start || !e.changedTouches || !e.changedTouches.length) return;

    const touch = e.changedTouches[0];
    if (Math.abs(touch.clientX - start.x) > 20 || Math.abs(touch.clientY - start.y) > 20) return;

    const now = Date.now();
    if (now - lastTapAt < 320 && Math.abs(touch.clientX - lastTapX) < 60) {
      lastTapAt = 0;
      handleDoubleTap(touch.clientX);
      return;
    }
    lastTapAt = now;
    lastTapX = touch.clientX;
  };

  videoWrapper.addEventListener("touchend", onTouchEnd, { passive: true });
  videoWrapper.addEventListener("touchcancel", () => {
    if (gesture && gesture.active) hideGestureHint(700);
    gesture = null;
  }, { passive: true });
}

applyBrightness(getBrightness());
initPlayerGestures();

/********** SISTEMA DE BOTONES **********/
function doLogout() {
  logoutRequested = true;
  liveSession = false;
  remoteLoginBusy = false;
  loginCancelled = false;
  try {
    sessionStorage.setItem(LOGOUT_AT_KEY, String(Date.now()));
  } catch (e) {}
  sendActivity("stop");
  stopActivityMonitoring();
  stopRemotePolling();
  clearInterval(epgRefreshTimer);
  clearInterval(epgReloadTimer);
  clearTimeout(epgRetryTimer);
  clearPlaybackRetry();
  currentChannelRef = null;
  currentlyPlayingId = null;
  localStorage.removeItem("xtream_user");
  document.documentElement.classList.remove("has-session");
  stopPlayback();
  showVideoSpinner(false);
  currentUser = null;
  sessionToken = null;
  activeConnection = null;
  channelsData = [];
  categoriesData = {};
  channelById = new Map();
  setLoginStatus(
    peekLastList()
      ? "Sesión cerrada. Pulsa Recargar para volver a entrar, o escanea el QR si quieres otra lista."
      : "Sesión cerrada. Escanea el QR para cargar la lista."
  );
  showScreen("login");
  startRemotePolling();
}

async function forceReloadApp() {
  // Durante la carga remota, un OK del mando sobre Recargar reiniciaba al splash.
  if (remoteLoginBusy || (liveSession && channelsData.length)) {
    showToast(remoteLoginBusy ? "Espera: cargando la lista…" : "Ya estás dentro. Usa Actualizar en el menú.");
    return;
  }
  setLoginStatus("Recargando…");
  showSpinner(true, "Recargando…");
  try {
    sessionStorage.removeItem(LOGOUT_AT_KEY);
  } catch (e) {}
  try {
    const last = localStorage.getItem(LAST_LIST_KEY);
    if (last) localStorage.setItem(SESSION_KEY, last);
  } catch (e) {}
  try {
    if (navigator.serviceWorker) {
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage("limpiar-cache");
      }
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch (e) {}
  try {
    if (window.caches && caches.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) {}
  const url = new URL(window.location.href);
  url.searchParams.set("r", String(Date.now()));
  url.searchParams.set("v", "20261130f");
  window.location.replace(url.toString());
}

async function doRefresh() {
  if (!currentUser) return;
  if (currentUser.isMerged || activeListId === ALL_LISTS_ID) {
    showToast("Elige una lista concreta para actualizarla");
    return;
  }
  const ok = await performLoginAction(
    currentUser.server,
    currentUser.username,
    currentUser.password,
    currentUser.m3uUrl
  );
  showToast(ok ? "Lista actualizada correctamente" : "Error al actualizar la lista");
}

const spinnerCancelBtn = document.getElementById("spinnerCancelBtn");
if (spinnerCancelBtn) spinnerCancelBtn.addEventListener("click", cancelLogin);

const logoutBtn = document.getElementById("logoutBtn");
if (logoutBtn) logoutBtn.addEventListener("click", doLogout);

const refreshBtn = document.getElementById("refreshBtn");
if (refreshBtn) refreshBtn.addEventListener("click", doRefresh);

const forceReloadBtn = document.getElementById("forceReloadBtn");
if (forceReloadBtn) forceReloadBtn.addEventListener("click", forceReloadApp);

const clearListsBtn = document.getElementById("clearListsBtn");
if (clearListsBtn) {
  clearListsBtn.addEventListener("click", () => {
    clearAllStoredLists({ goLogin: true });
  });
}
const loginDebugCopyBtn = document.getElementById("loginDebugCopyBtn");
if (loginDebugCopyBtn) {
  loginDebugCopyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(formatListDebug());
      showToast("Debug copiado");
    } catch (e) {
      showToast("No se pudo copiar");
    }
  });
}

getTvHeaderActions().forEach((btn, i) => {
  btn.addEventListener("focus", () => {
    if (!isTvLayout() || isLoginScreenActive()) return;
    if (currentFocus.col === TV_HEADER_COL && currentFocus.row === i) return;
    currentFocus.col = TV_HEADER_COL;
    currentFocus.row = i;
    updateCursorVisuals();
  });
});

const spinnerSkip = document.getElementById("spinnerSkip");
if (spinnerSkip) {
  spinnerSkip.addEventListener("click", (ev) => {
    // El clic no debe llegar al vídeo, que lo interpretaría como pausa.
    ev.stopPropagation();
    skipPlaybackHold("espera saltada a mano");
  });
}

const bufferSelect = document.getElementById("bufferSelect");
if (bufferSelect) {
  bufferSelect.value = String(getBufferSeconds());
  if (!bufferSelect.value) bufferSelect.value = String(setBufferSeconds(DEFAULT_BUFFER_SECONDS));
  bufferSelect.addEventListener("change", () => {
    const n = setBufferSeconds(bufferSelect.value);
    showToast(n > 0 ? "Colchón de " + n + "s antes de ver imagen" : "Arranque rápido, sin esperar colchón");
  });
}

window.addEventListener("pagehide", stopPlayback);

window.addEventListener("beforeunload", () => {
  if (currentUser && !currentUser.isM3U) {
    try {
      navigator.sendBeacon(
        "activity_api.php",
        new Blob([JSON.stringify({ username: currentUser.username, action: "stop" })], {
          type: "application/json",
        })
      );
    } catch (e) {}
  }
});

/********** NAVEGACIÓN SMART TV (MANDO COMPLETO) **********/
const BACK_KEYS = ["Escape", "Backspace", "BrowserBack", "GoBack"];
// El botón Atrás de los mandos de Tizen y webOS llega con estos códigos.
const BACK_KEYCODES = [10009, 461];
const OK_KEYCODES = [13, 23];

function isTypingTarget(target) {
  return !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
}

function isConfirmKey(e) {
  return (
    e.key === "Enter" ||
    e.key === "OK" ||
    e.key === "Select" ||
    e.key === "NumpadEnter" ||
    OK_KEYCODES.includes(e.keyCode)
  );
}

function isLoginScreenActive() {
  const loginScreen = document.getElementById("loginScreen");
  return !!(loginScreen && loginScreen.style.display !== "none" && loginScreen.classList.contains("active"));
}

function initTvLoginFocus() {
  if (!isLoginScreenActive() || remoteLoginBusy || liveSession) return;
  const reload = document.getElementById("forceReloadBtn");
  if (!reload) return;
  reload.classList.add("login-focus");
  if (isTvLayout()) {
    try {
      reload.focus({ preventScroll: true });
    } catch (e) {
      reload.focus();
    }
  }
}

// Al salir de pantalla completa el cursor vuelve a la lista, sobre el canal
// que se está viendo, para poder seguir zapeando con el mando.
function focusChannelList() {
  currentFocus.col = 1;
  const playing = findVirtualIndexByChannelId(currentlyPlayingId);
  const last = findVirtualIndexByChannelId(peekLastChannelId());
  if (playing >= 0) currentFocus.row = playing;
  else if (last >= 0) currentFocus.row = last;
  else currentFocus.row = Math.min(currentFocus.row || 0, Math.max(0, virtualList.length - 1));
  ensureTvChannelVisible();
  updateCursorVisuals();
}

function markTvCursor() {
  document.querySelectorAll(".category-btn, .channel-item").forEach((el) => el.classList.remove("cursor"));
  if (currentFocus.col === 0) {
    const cat = document.querySelectorAll(".category-btn")[currentFocus.row];
    if (cat) cat.classList.add("cursor");
    return;
  }
  if (currentFocus.col !== 1) return;
  const ch = virtualList[currentFocus.row];
  if (!ch || !channelsContainer) return;
  const el = channelsContainer.querySelector(
    '.channel-item[data-id="' + CSS.escape(String(virtualRowId(ch))) + '"]'
  );
  if (el) el.classList.add("cursor");
}

function tvFocusedChannel() {
  return currentFocus.col === 1 ? virtualList[currentFocus.row] || null : null;
}

function toggleTvFavorite() {
  const ch = tvFocusedChannel();
  if (!ch) return false;
  const target = resolvePlayable(ch);
  if (!target) return false;
  toggleFavorite(target);
  showToast(isFavorite(target.id) ? "Añadido a Favoritos" : "Quitado de Favoritos");
  markTvCursor();
  return true;
}

function activateTvChannel() {
  const item = tvFocusedChannel();
  if (!item) return;
  const channel = resolvePlayable(item);
  if (!channel) return;
  if (itemContainsChannel(item, currentlyPlayingId)) enterNativeFullscreen();
  else selectChannel(channel);
}

let tvOkHoldTimer = null;
let tvOkHoldFired = false;

function clearTvOkHold() {
  clearTimeout(tvOkHoldTimer);
  tvOkHoldTimer = null;
}

function isYellowKey(e) {
  return (
    e.key === "Yellow" ||
    e.key === "F2" ||
    e.key === "ColorF2Yellow" ||
    e.keyCode === 185 ||
    e.keyCode === 405
  );
}

document.addEventListener("keydown", (e) => {
  if (isSplashActive()) {
    const skipSplash =
      e.key === "Enter" ||
      e.key === " " ||
      e.key === "Escape" ||
      e.key === "OK" ||
      e.key === "Select" ||
      BACK_KEYS.includes(e.key) ||
      BACK_KEYCODES.includes(e.keyCode);
    if (skipSplash) {
      e.preventDefault();
      dismissSplash();
    }
    return;
  }

  if (isApkUpdateOpen()) {
    if (BACK_KEYS.includes(e.key) || BACK_KEYCODES.includes(e.keyCode)) {
      e.preventDefault();
      snoozeApkUpdate();
      return;
    }
    if (handleApkUpdateKeys(e)) return;
  }

  const digit = e.key >= "0" && e.key <= "9" ? e.key : "";
  const onPlayer = document.getElementById("mainScreen") && document.getElementById("mainScreen").classList.contains("active");
  if (digit && onPlayer && !isTypingTarget(e.target) && !isSplashActive() && !isDnsOverlayOpen()) {
    e.preventDefault();
    if (digit === "0") noteDebugZero();
    noteZapDigit(digit);
    return;
  }

  const zapKey = isChannelZapKey(e);
  if (zapKey && onPlayer && !isTypingTarget(e.target) && !isLoginScreenActive() && !isDnsOverlayOpen()) {
    e.preventDefault();
    zapRelativeChannel(zapKey);
    return;
  }

  if (BACK_KEYS.includes(e.key) || BACK_KEYCODES.includes(e.keyCode)) {
    if (e.key === "Backspace" && isTypingTarget(e.target)) return;
    if (isLoginScreenActive()) return;
    e.preventDefault();
    if (isDnsOverlayOpen()) {
      showDnsOverlay(false);
      return;
    }
    if (exitNativeFullscreen()) {
      focusChannelList();
      return;
    }
    if (isFullscreen()) {
      exitFullscreen();
      focusChannelList();
      return;
    }
    if (isTvLayout() && onPlayer && currentFocus.col === TV_HEADER_COL) {
      focusTvCategoryColumn();
      updateCursorVisuals();
      return;
    }
    if (isTvLayout() && onPlayer && currentFocus.col === 1) {
      focusTvCategoryColumn();
      updateCursorVisuals();
      return;
    }
    setDebugOpen(false);
    return;
  }

  if (isYellowKey(e) && isTvLayout() && onPlayer) {
    e.preventDefault();
    toggleTvFavorite();
    return;
  }

  if (e.key === " " || e.key === "MediaPlayPause" || e.key === "MediaPlay") {
    if (isLoginScreenActive() || isTypingTarget(e.target) || !video) return;
    e.preventDefault();
    if (video.paused) video.play();
    else video.pause();
    return;
  }

  if (isLoginScreenActive()) {
    const reload = document.getElementById("forceReloadBtn");
    if (remoteLoginBusy || liveSession) {
      if (isConfirmKey(e) || ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (reload) {
        reload.classList.remove("login-focus");
        try {
          reload.blur();
        } catch (err) {}
      }
      return;
    }
    if (reload && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      reload.classList.add("login-focus");
      try {
        reload.focus({ preventScroll: true });
      } catch (err) {
        reload.focus();
      }
      return;
    }
    // OK sobre Recargar: solo si el foco está ahí a propósito (no durante carga).
    if (isConfirmKey(e)) {
      if (reload && (document.activeElement === reload || reload.classList.contains("login-focus"))) {
        e.preventDefault();
        forceReloadApp();
      } else {
        e.preventDefault();
      }
      return;
    }
    return;
  }

  const validKeys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "OK", "Select"];
  if (!validKeys.includes(e.key) && !isConfirmKey(e)) return;
  if (isDnsOverlayOpen()) {
    handleDnsOverlayKeys(e);
    return;
  }

  if (isConfirmKey(e) && isTvLayout() && currentFocus.col === 1) {
    if (e.repeat) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    tvOkHoldFired = false;
    clearTvOkHold();
    tvOkHoldTimer = setTimeout(() => {
      tvOkHoldFired = true;
      toggleTvFavorite();
    }, 550);
    return;
  }

  const fullscreen = isFullscreen() || nativeFullscreen;

  // En TV a pantalla completa: ←/→ cambian de canal (mandos sin CH+/PROG+).
  if (isTvLayout() && fullscreen && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    e.preventDefault();
    zapRelativeChannel(e.key === "ArrowRight" ? 1 : -1);
    return;
  }

  if (!isTvLayout() && (fullscreen || currentFocus.col === 2)) {
    if (isConfirmKey(e)) {
      e.preventDefault();
      if (fullscreen) {
        exitFullscreen();
        focusChannelList();
      } else {
        enterFullscreen();
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      video.volume = Math.min(1, video.volume + 0.1);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      video.volume = Math.max(0, video.volume - 0.1);
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      if (fullscreen && currentlyPlayingId) {
        zapRelativeChannel(1);
        return;
      }
      seekBy(15);
      return;
    }
    if (e.key === "ArrowLeft") {
      if (!fullscreen && currentFocus.col === 2) {
        currentFocus.col = 1;
        updateCursorVisuals();
        return;
      }
      e.preventDefault();
      if (fullscreen && currentlyPlayingId) {
        zapRelativeChannel(-1);
        return;
      }
      seekBy(-15);
      return;
    }
    return;
  }

  if (isTvLayout()) e.preventDefault();
  else if (e.key !== "Enter" && !isConfirmKey(e)) e.preventDefault();

  const catCount = categoryNamesCache.length || document.querySelectorAll(".category-btn").length;
  const channels = document.querySelectorAll(".channel-item");
  const headerActions = getTvHeaderActions();

  if (currentFocus.col === TV_HEADER_COL && isTvLayout()) {
    if (e.key === "ArrowRight" && currentFocus.row < headerActions.length - 1) currentFocus.row++;
    else if (e.key === "ArrowLeft" && currentFocus.row > 0) currentFocus.row--;
    else if (e.key === "ArrowDown") {
      focusTvCategoryColumn();
      updateCursorVisuals();
      return;
    } else if (isConfirmKey(e) && headerActions[currentFocus.row]) {
      headerActions[currentFocus.row].click();
      return;
    }
    updateCursorVisuals();
    return;
  }

  if (e.key === "ArrowRight") {
    if (currentFocus.col === 0) {
      if (isTvLayout()) enterTvChannelsColumn();
      else if (channels.length > 0) {
        currentFocus.col = 1;
        currentFocus.row = 0;
      }
    } else if (currentFocus.col === 1) {
      // Siguiente canal de la lista (también al final de cada fila de la cuadrícula).
      if (currentFocus.row < virtualList.length - 1) {
        currentFocus.row++;
        if (isTvLayout()) ensureTvChannelVisible();
      }
    }
  } else if (e.key === "ArrowLeft") {
    if (currentFocus.col === 1) {
      const cols = channelGridCols();
      if (cols > 1 && currentFocus.row % cols > 0) {
        currentFocus.row--;
        if (isTvLayout()) ensureTvChannelVisible();
      } else if (catCount > 0) {
        focusTvCategoryColumn();
      }
    }
  } else if (e.key === "ArrowDown") {
    if (currentFocus.col === 0 && currentFocus.row < catCount - 1) {
      currentFocus.row++;
      if (isTvLayout()) {
        const name = categoryNamesCache[currentFocus.row];
        if (name) scheduleCategorySelect(name, { keepFocus: true });
      }
    } else if (currentFocus.col === 1) {
      const cols = channelGridCols();
      if (isTvLayout()) {
        const next = currentFocus.row + cols;
        if (next < virtualList.length) currentFocus.row = next;
        else if (currentFocus.row < virtualList.length - 1) currentFocus.row = virtualList.length - 1;
        ensureTvChannelVisible();
      } else if (currentFocus.row < channels.length - 1) currentFocus.row++;
    }
  } else if (e.key === "ArrowUp") {
    if (currentFocus.col === 0 && currentFocus.row > 0) {
      currentFocus.row--;
      if (isTvLayout()) {
        const name = categoryNamesCache[currentFocus.row];
        if (name) scheduleCategorySelect(name, { keepFocus: true });
      }
    } else if (currentFocus.col === 0 && currentFocus.row <= 0 && isTvLayout()) {
      focusTvHeader(0);
      updateCursorVisuals();
      return;
    } else if (currentFocus.col === 1 && currentFocus.row > 0) {
      const cols = channelGridCols();
      if (isTvLayout()) {
        currentFocus.row = Math.max(0, currentFocus.row - cols);
        ensureTvChannelVisible();
      } else currentFocus.row--;
    } else if (currentFocus.col === 1 && currentFocus.row <= 0 && isTvLayout()) {
      focusTvHeader(0);
      updateCursorVisuals();
      return;
    }
  } else if (isConfirmKey(e)) {
    if (currentFocus.col === 0 && (categoryNamesCache[currentFocus.row] || catCount)) {
      if (isTvLayout()) enterTvChannelsColumn();
      else {
        currentFocus.col = 1;
        currentFocus.row = 0;
      }
    } else if (currentFocus.col === 1) {
      if (isTvLayout()) activateTvChannel();
      else if (channels[currentFocus.row]) channels[currentFocus.row].click();
    }
  }
  updateCursorVisuals();
});

document.addEventListener("keyup", (e) => {
  if (!isTvLayout() || !isConfirmKey(e) || currentFocus.col !== 1) return;
  if (isLoginScreenActive() || isSplashActive()) return;
  e.preventDefault();
  const held = tvOkHoldFired;
  clearTvOkHold();
  tvOkHoldFired = false;
  if (!held) activateTvChannel();
});

function updateCursorVisuals() {
  document.querySelectorAll(".category-btn, .channel-item").forEach((el) => el.classList.remove("cursor"));
  getTvHeaderActions().forEach((el) => el.classList.remove("cursor"));
  let target = null;
  if (currentFocus.col === TV_HEADER_COL) {
    const actions = getTvHeaderActions();
    target = actions[currentFocus.row] || actions[0];
    if (target) {
      target.classList.add("cursor");
      if (document.activeElement !== target) {
        try {
          target.focus({ preventScroll: true });
        } catch (e) {
          target.focus();
        }
      }
    }
    if (video) video.style.outline = "none";
    return;
  }
  if (currentFocus.col === 0) {
    target = document.querySelectorAll(".category-btn")[currentFocus.row];
  } else if (currentFocus.col === 1) {
    const ch = virtualList[currentFocus.row];
    if (ch && channelsContainer) {
      target = channelsContainer.querySelector(
        '.channel-item[data-id="' + CSS.escape(String(virtualRowId(ch))) + '"]'
      );
    }
    if (!target) target = document.querySelectorAll(".channel-item")[currentFocus.row];
  }
  if (video) video.style.outline = "none";
  const headerActive = document.activeElement;
  if (headerActive && getTvHeaderActions().indexOf(headerActive) >= 0) headerActive.blur();
  if (target) {
    target.classList.add("cursor");
    target.scrollIntoView({ block: "nearest", behavior: "auto" });
    if (currentFocus.col === 0 && !isTvLayout()) {
      selectCategory(target.dataset.category);
    }
  }
}

const debugProbeBtn = document.getElementById("debugProbeBtn");
if (debugProbeBtn) debugProbeBtn.addEventListener("click", probeStream);
const playerDebugProbeBtn = document.getElementById("playerDebugProbeBtn");
if (playerDebugProbeBtn) playerDebugProbeBtn.addEventListener("click", probeStream);
const playerDebugCopyBtn = document.getElementById("playerDebugCopyBtn");
if (playerDebugCopyBtn) {
  playerDebugCopyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(formatPlayerDebug());
      showToast("Debug copiado");
    } catch (e) {
      showToast("No se pudo copiar");
    }
  });
}

const debugCopyBtn = document.getElementById("debugCopyBtn");
if (debugCopyBtn) {
  debugCopyBtn.addEventListener("click", async () => {
    const text = getDebugReport();
    try {
      await navigator.clipboard.writeText(text);
      showToast("Debug copiado");
    } catch (e) {
      showToast("No se pudo copiar");
    }
  });
}
const debugCloseBtn = document.getElementById("debugCloseBtn");
if (debugCloseBtn) debugCloseBtn.addEventListener("click", () => setDebugOpen(false));

const headerTitle = document.querySelector(".header-left h1");
if (headerTitle) {
  headerTitle.addEventListener("click", () => {
    debugTitleTaps++;
    clearTimeout(debugTitleTimer);
    debugTitleTimer = setTimeout(() => {
      debugTitleTaps = 0;
    }, 1600);
    if (debugTitleTaps >= 5) {
      debugTitleTaps = 0;
      setDebugOpen(true);
      showToast("Modo debug");
    }
  });
}
