#pragma once

// =============================================================================
// DaysideStation e-paper panel firmware — Seeed reTerminal E1003 (IT8951 Gray16)
// =============================================================================
// Fully local. The panel is a "remote control for your own server":
//   wake (button or timer) -> WiFi -> [optional action GET] -> GET /config ->
//   compare image_hash to the cached one; ONLY if it changed: GET PNG ->
//   decode to luma -> Floyd-Steinberg dither to Gray16 -> push to panel -> sleep.
//
// Change detection lives on /config, not /panel. /config is a CHEAP key=value
// snapshot of the server's now-state: rotation, button map, next_wake cadence,
// and an `image_hash` fingerprint of every pixel-affecting input. Most wakes the
// hash is unchanged, so the panel skips the expensive PNG download AND the ~3s
// e-ink refresh and goes straight back to sleep — that's what makes a short poll
// interval viable on battery.
//
// PNG decode uses pngle (vendored into lib/seeed/ by tools/fetch-deps.mjs). The
// dither + 4bpp packing are done here, 1 byte/pixel, because the full RGB888
// buffer Seeed's dither_image needs (~7.9MB) doesn't fit beside the 1.32MB
// Gray16 sprite in 8MB PSRAM. The endpoint just serves a normal PNG.
//
// Config (Wi-Fi, host, panel id, buttons) is generated into include/config.h
// from the household SSOT (screens/kitchen-eink.yml) — never hardcoded here.
// =============================================================================
#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <esp_sleep.h>
#include <esp_system.h>   // esp_reset_reason()
#include <driver/rtc_io.h>

#include "PanelDisplay.h"
#include "config.h"        // generated, gitignored
#ifndef OTA_ENABLED
#define OTA_ENABLED 0
#endif
#if OTA_ENABLED
#include <ArduinoOTA.h>
#endif


// Content fingerprint of the image currently drawn on the panel. /config returns
// `image_hash` (server's SHA-1 of every pixel-affecting input); we render only
// when it differs from this, then store the new one. Held in RTC slow memory so
// it survives deep sleep; a cold power-cut zeroes it, so the first wake after
// that always renders and self-heals. SHA-1 hex is 40 chars; 48 leaves room for
// the NUL. The server's value for THIS wake is captured (RAM) in g_serverHash.
RTC_DATA_ATTR static char g_imgHash[48] = { 0 };   // last-rendered (survives sleep)
static char g_serverHash[48] = { 0 };              // advertised by /config this wake
static char g_imagePath[96]  = { 0 };              // server-supplied PNG path (relative)

// ---- runtime config (fetched from the server, cached in RTC) ----------------
// Only the bootstrap (Wi-Fi/host/port/id) is compiled in (config.h). Everything
// that might change — panel rotation, the button->action map, sleep cadence — is
// fetched each wake from GET /config (rotation, btn_*, next_wake, image_hash), so
// changing it is a SSOT edit + redeploy, never a reflash. Values live in RTC so a
// timer wake reuses the last config without re-fetching if the server is briefly
// down; a cold power-cut zeroes them and we fall back to the safety defaults.
//
// Button GPIOs are hardware-class (fixed on the E1003), so they stay compiled in.
static constexpr int BTN_GREEN_GPIO = 3;
static constexpr int BTN_RIGHT_GPIO = 4;
static constexpr int BTN_LEFT_GPIO  = 5;
// Inert safety fallbacks — used ONLY on a cold boot when /config is unreachable.
static constexpr int      DEF_ROTATION   = 0;        // landscape
static constexpr uint32_t FALLBACK_SLEEP = 30 * 60;  // 30 min, matches server default

RTC_DATA_ATTR static bool     g_haveConfig = false;
RTC_DATA_ATTR static int      g_rotation   = DEF_ROTATION;
RTC_DATA_ATTR static char     g_actGreen[16] = "select";
RTC_DATA_ATTR static char     g_actRight[16] = "next";
RTC_DATA_ATTR static char     g_actLeft[16]  = "prev";
// Server-driven sleep cadence (seconds). 0 until the first /panel header arrives.
RTC_DATA_ATTR static uint32_t g_nextWakeSec = 0;
// How long to stay awake for a wireless update this wake (seconds, 0 = none). Not
// kept across sleep: only a fresh /config may ask, so it cannot outlive its setting.
static uint32_t g_updateWindowSec = 0;
static constexpr uint32_t UPDATE_WINDOW_MAX = 300;   // battery: never longer than this
static constexpr int      UPDATE_MIN_MV     = 3500;  // too flat to rewrite flash safely

// ---- telemetry (pushed to the server, piggybacked on the /config GET) -------
// A deep-sleep battery panel is unreachable ~99.99% of the time, so it can't host
// a status server. Instead it REPORTS on each wake — the always-on backend stores
// it and you query the backend. Zero extra wake cost: it rides the /config GET.
static int         g_batMv   = 0;        // battery millivolts (0 = unread)
static const char* g_wakeStr = "boot";   // what woke us: green/right/left/timer/boot


static String urlHost()   { return String("http://") + DS_HOST + ":" + DS_PORT; }
// Panel id is a path segment (matches the v1 API convention, not a ?id= query).
static String urlBase()   { return urlHost() + "/api/v1/eink/" + PANEL_ID; }
// /config carries this wake's telemetry as query params; the backend records them.
static String urlConfig() {
  String u = urlBase() + "/config";
  u += "?bat="    + String(g_batMv);
  u += "&rssi="   + String(WiFi.RSSI());
  u += "&wake="   + String(g_wakeStr);
  u += "&up="     + String(millis());
  u += "&heap="   + String((unsigned)ESP.getFreeHeap());
  u += "&psram="  + String((unsigned)ESP.getFreePsram());
  u += "&rst="    + String((int)esp_reset_reason());
  return u;
}
static String urlPanel()  { return urlBase() + "/panel"; }
static String urlAction(const char* a) { return urlBase() + "/action/" + a; }
// Prefer the PNG path /config advertised (an absolute /api/... path the server
// controls), prefixed with host:port; fall back to the compiled default.
static String urlPanelResolved() { return g_imagePath[0] ? (urlHost() + g_imagePath) : urlPanel(); }

// Every request goes to our own server, which knows the panels by their service key
// (__docs/reference/iam/background-services.md). The key is absent until one is issued.
static bool openStation(HTTPClient& http, WiFiClient& c, const String& url) {
  if (!http.begin(c, url)) return false;
#ifdef DS_KEY_ENABLED
  if (DS_KEY[0]) http.addHeader("Authorization", String("Bearer ") + DS_KEY);
#endif
  return true;
}

static bool wifiUp() {
  if (WiFi.status() == WL_CONNECTED) return true;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 15000) delay(100);
  return WiFi.status() == WL_CONNECTED;
}

// Copy a value into a fixed char buffer (trim + bound; ignore empties so a blank
// server value never blanks the cached field). cap = sizeof(dst).
static void setField(char* dst, size_t cap, const String& v) {
  String s = v; s.trim();
  if (!s.length() || s.length() >= cap) return;
  strncpy(dst, s.c_str(), cap - 1); dst[cap - 1] = '\0';
}

// Fetch the state snapshot from /config and apply it. The body is lib-free
// `key=value` lines (text/plain) so we need no JSON parser:
//   rotation, btn_green/right/left   -> runtime config (cached in RTC)
//   next_wake                        -> server-driven sleep cadence (seconds)
//   image                            -> PNG path to pull when the hash changed
//   image_hash                       -> content fingerprint we diff against cache
// Returns true if a snapshot was applied; on any failure the caller keeps the
// RTC-cached config (or compiled safety defaults on a cold boot) and, crucially,
// will NOT render (g_serverHash stays empty -> no false "changed").
static bool fetchConfig() {
  HTTPClient http; WiFiClient c;
  if (!openStation(http, c, urlConfig())) { LOG.println("[eink] config begin fail"); return false; }
  int code = http.GET();
  if (code != HTTP_CODE_OK) { LOG.printf("[eink] config GET %d\n", code); http.end(); return false; }
  String body = http.getString();
  http.end();

  int start = 0;
  while (start < (int)body.length()) {
    int nl = body.indexOf('\n', start);
    String line = (nl < 0) ? body.substring(start) : body.substring(start, nl);
    start = (nl < 0) ? body.length() : nl + 1;
    line.trim();
    int eq = line.indexOf('=');
    if (eq <= 0) continue;
    String key = line.substring(0, eq); key.trim();
    String val = line.substring(eq + 1); val.trim();
    if      (key == "rotation")   g_rotation = val.toInt();
    else if (key == "btn_green")  setField(g_actGreen, sizeof(g_actGreen), val);
    else if (key == "btn_right")  setField(g_actRight, sizeof(g_actRight), val);
    else if (key == "btn_left")   setField(g_actLeft,  sizeof(g_actLeft),  val);
    else if (key == "next_wake")  { long nw = val.toInt(); if (nw > 0) g_nextWakeSec = (uint32_t)nw; }
    else if (key == "update_window") { long uw = val.toInt(); if (uw > 0) g_updateWindowSec = min((uint32_t)uw, UPDATE_WINDOW_MAX); }
    else if (key == "image")      setField(g_imagePath, sizeof(g_imagePath), val);
    else if (key == "image_hash") setField(g_serverHash, sizeof(g_serverHash), val);
  }
  g_haveConfig = true;
  LOG.printf("[eink] config rot=%d g=%s r=%s l=%s wake=%us hash=%s\n",
             g_rotation, g_actGreen, g_actRight, g_actLeft, g_nextWakeSec, g_serverHash);
  return true;
}

// Fire-and-forget action notify; server updates its per-panel view state.
static void sendAction(const char* action) {
  HTTPClient http; WiFiClient c;
  if (openStation(http, c, urlAction(action))) { http.GET(); http.end(); }
}

// Stream the PNG straight into pngle (no full-file buffering). This is the
// expensive path — the caller only reaches it after /config's image_hash said
// the content changed, so it's an unconditional GET (no If-None-Match / 304).
// Returns true on a clean decode into g_gray.
static bool fetchAndDecode() {
  HTTPClient http; WiFiClient c;
  if (!openStation(http, c, urlPanelResolved())) { LOG.println("[eink] http begin fail"); return false; }

  int code = http.GET();
  if (code != HTTP_CODE_OK) { LOG.printf("[eink] GET %d\n", code); http.end(); return false; }

  int len = http.getSize();                 // Content-Length, or -1 if chunked
  WiFiClient* s = http.getStreamPtr();
  pngle_t* p = pngle_new();
  pngle_set_draw_callback(p, on_draw);

  uint8_t buf[2048];
  bool ok = true;
  uint32_t lastData = millis();
  // Drain buffered bytes BEFORE honoring a disconnect: the server closes the TCP
  // connection as soon as it finishes sending, so http.connected() can go false
  // while the tail is still in the RX buffer. Reading until connected() (the old
  // bug) dropped that tail — invisible on the 41KB grey image, but lopped the
  // bottom ~15% off the 1.44MB colour image. Loop on remaining length instead.
  while (len != 0) {
    const size_t avail = s->available();
    if (avail) {
      const int n = s->readBytes(buf, avail > sizeof(buf) ? sizeof(buf) : avail);
      if (n > 0) {
        if (pngle_feed(p, buf, n) < 0) { LOG.printf("[eink] png: %s\n", pngle_error(p)); ok = false; break; }
        if (len > 0) len -= n;
        lastData = millis();
      }
    } else if (!s->connected()) {
      break;                                // nothing buffered AND closed -> done
    } else if (millis() - lastData > 20000) {
      LOG.println("[eink] stream stall"); ok = false; break;   // safety net
    } else {
      delay(2);                             // connected, waiting for more bytes
    }
  }
  const bool complete = (len == 0 || len < 0);   // all Content-Length bytes consumed
  pngle_destroy(p);
  http.end();
  if (!complete) LOG.printf("[eink] truncated: %d bytes short\n", len);

  return ok && complete && g_buf && g_w > 0 && g_h > 0;
}


// Stay awake for a password-protected wireless update when the server asks for one.
// A sleeping panel cannot be reached, so the server opens the window from /config.
// A finished update restarts into the new image; a failed one never switches slots,
// and the restart brings back the current image.
static void waitForUpdate() {
#if OTA_ENABLED
  if (!g_updateWindowSec) return;
  if (g_batMv > 0 && g_batMv < UPDATE_MIN_MV) {
    LOG.printf("[eink] update window skipped: battery %dmV\n", g_batMv);
    return;
  }
  ArduinoOTA.setHostname(PANEL_ID);
  ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA.onEnd([]()   { LOG.println("[eink] update complete"); });
  ArduinoOTA.onError([](ota_error_t e) {
    LOG.printf("[eink] update FAILED %u\n", (unsigned)e);
    // A wrong password changes nothing: keep listening. Anything later restarts.
    if (e != OTA_AUTH_ERROR) { delay(200); ESP.restart(); }
  });
  ArduinoOTA.begin();
  LOG.printf("[eink] waiting %us for an update as %s.local\n", (unsigned)g_updateWindowSec, PANEL_ID);
  const uint32_t t0 = millis();
  while (millis() - t0 < g_updateWindowSec * 1000UL) { ArduinoOTA.handle(); delay(10); }
  ArduinoOTA.end();
#endif
}

static void sleepNow() {
  const uint64_t mask =
      (1ULL << BTN_GREEN_GPIO) | (1ULL << BTN_RIGHT_GPIO) | (1ULL << BTN_LEFT_GPIO);
  // Buttons are active-low; wake when any goes LOW. ext1 (not ext0) supports a mask.
  rtc_gpio_pullup_en((gpio_num_t)BTN_GREEN_GPIO);
  rtc_gpio_pullup_en((gpio_num_t)BTN_RIGHT_GPIO);
  rtc_gpio_pullup_en((gpio_num_t)BTN_LEFT_GPIO);
  esp_sleep_enable_ext1_wakeup(mask, ESP_EXT1_WAKEUP_ANY_LOW);
  // Cadence is server-driven (/config next_wake); fall back to the compiled safety
  // value only before the first successful snapshot (e.g. server-down boot).
  const uint64_t sec = g_nextWakeSec > 0 ? (uint64_t)g_nextWakeSec : (uint64_t)FALLBACK_SLEEP;
  esp_sleep_enable_timer_wakeup(sec * 1000000ULL);
  LOG.printf("[eink] deep sleep %llus\n", (unsigned long long)sec);
  LOG.flush();
  boardSleep();
  esp_deep_sleep_start();
}

static void ownerSetup() {
  boardWake();
  LOG.begin(115200, SERIAL_8N1, PIN_DBG_RX, PIN_DBG_TX);
  delay(50);
  LOG.println("\n[eink] boot");

  // Which button (if any) woke us? Capture the GPIO now; map it to an action
  // string AFTER /config (the map is server-driven, cached in RTC).
  int wokeBtn = -1;   // 0=green, 1=right, 2=left
  if (esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT1) {
    const uint64_t st = esp_sleep_get_ext1_wakeup_status();
    if      (st & (1ULL << BTN_GREEN_GPIO)) wokeBtn = 0;
    else if (st & (1ULL << BTN_RIGHT_GPIO)) wokeBtn = 1;
    else if (st & (1ULL << BTN_LEFT_GPIO))  wokeBtn = 2;
  }

  // Telemetry gathered before WiFi: wake cause + battery (RSSI/heap added at send).
  g_wakeStr = wokeBtn == 0 ? "green" : wokeBtn == 1 ? "right" : wokeBtn == 2 ? "left"
            : (esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_TIMER ? "timer" : "boot");
  g_batMv = readBatteryMv();
  LOG.printf("[eink] telemetry wake=%s bat=%dmV\n", g_wakeStr, g_batMv);

  if (!wifiUp()) { LOG.println("[eink] wifi FAIL"); sleepNow(); }
  LOG.printf("[eink] wifi ok ssid=%s ip=%s\n", WIFI_SSID, WiFi.localIP().toString().c_str());

  // Pull the state snapshot first: rotation + button map (for this render),
  // next_wake (cadence), and image_hash (change gate). On failure we keep the
  // RTC-cached config but g_serverHash stays empty, so we won't render blind.
  bool haveSnap = fetchConfig();

  // A button press mutates the server-side view, so notify it and re-snapshot to
  // pick up the NEW view's image_hash before deciding whether to redraw.
  const char* action = wokeBtn == 0 ? g_actGreen
                     : wokeBtn == 1 ? g_actRight
                     : wokeBtn == 2 ? g_actLeft
                     : nullptr;
  LOG.printf("[eink] wake action=%s\n", action ? action : "(timer/boot)");
  if (action) {
    sendAction(action);
    haveSnap = fetchConfig();
  }

  // Render only when the server's content fingerprint differs from what we last
  // drew (or we've never drawn — cold boot). A no-op 'select' leaves the hash
  // unchanged, so it correctly skips the ~3s refresh.
  const bool changed = haveSnap &&
      (g_imgHash[0] == '\0' || strcmp(g_imgHash, g_serverHash) != 0);

  if (!changed) {
    LOG.printf("[eink] unchanged (hash=%s); skipping render\n", g_serverHash);
  } else {
#if defined(EINK_GRAY16)
    // Gray16 needs its sprite allocated BEFORE decode (renderToPanel pushes into
    // it). Color allocates its framebuffer inside renderToPanel, after freeing RGB.
    epaper.begin();
    epaper.initGrayMode(GRAY_LEVEL16);
    epaper.setRotation((g_rotation / 90) & 3);
    epaper.fillSprite(TFT_GRAY_15);                  // start from white
#endif
    LOG.printf("[eink] fetching %s\n", urlPanelResolved().c_str());
    if (fetchAndDecode()) {
      renderToPanel(g_rotation);
      // Commit the fingerprint only after a clean decode+refresh, so a torn fetch
      // retries next wake instead of marking a half-drawn frame as current.
      strncpy(g_imgHash, g_serverHash, sizeof(g_imgHash) - 1);
      g_imgHash[sizeof(g_imgHash) - 1] = '\0';
    } else {
      LOG.println("[eink] fetch/decode failed; leaving prior image");
    }
  }

  waitForUpdate();
  sleepNow();
}

static void ownerLoop() { /* never runs — all work happens in setup(), then deep sleep */ }
