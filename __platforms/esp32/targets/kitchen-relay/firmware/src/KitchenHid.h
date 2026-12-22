#pragma once

static NimBLEClient* g_hidClient = nullptr;   // DS2278 BLE-HID central
static NimBLEClient* g_hidConn = nullptr;     // the reused object (see g_scaleConn)

static NimBLEAdvertisedDevice* g_hidTarget = nullptr;
static volatile bool g_doHidConnect = false;
static int  g_hidStreams = 0;              // subscribed report characteristics

// ---- barcode plumbing (transport-agnostic) ------------------------------
// Survived the Classic-SPP removal unchanged: the queues, the assembly buffer
// and the counters never cared how the bytes arrived. Only the decode differs —
// a BLE HID keyboard sends keycodes, Classic SPP sent the decoded symbol.
struct RawRep { uint16_t handle; uint8_t len; uint8_t d[40]; };
static QueueHandle_t g_bcQueue  = nullptr;   // completed barcode strings
static QueueHandle_t g_rawQueue = nullptr;   // raw reports, BLE task -> loop()
static String   g_code;                      // barcode being assembled
static uint32_t g_lastKeyMs = 0;             // when its last character arrived

static void flushBarcode() {
  if (!g_code.length()) return;
  char buf[128]; strncpy(buf, g_code.c_str(), sizeof(buf)-1); buf[sizeof(buf)-1]=0;
  xQueueSend(g_bcQueue, buf, 0); g_code="";
}

// ---- DS2278 BLE HID central ---------------------------------------------
// Ported from __platforms/esp32/targets/content-barcode-relay, which ran this end-to-end on
// 2026-07-11. The scanner must be set to "HID Bluetooth Low Energy
// (Discoverable)" (DS2278 PRG p.6-6); it then advertises as a standard BLE HID
// keyboard (service 0x1812) and streams boot/report keyboard input reports.
//
// This replaces the Classic-SPP DS6878 path. Both radios here are LE, which is
// why the scale and the scanner can share one ESP: the contention that made a
// Classic link die (HCI 0x08) does not arise between two LE connections.
static char hidToChar(uint8_t k, bool shift) {
  if (k >= 0x04 && k <= 0x1d) { char c = 'a' + (k - 0x04); return shift ? (char)(c - 32) : c; }
  if (k >= 0x1e && k <= 0x26) { const char* n = "123456789"; const char* sh = "!@#$%^&*("; return shift ? sh[k-0x1e] : n[k-0x1e]; }
  if (k == 0x27) return shift ? ')' : '0';
  switch (k) {
    case 0x2c: return ' ';
    case 0x2d: return shift ? '_' : '-';
    case 0x2e: return shift ? '+' : '=';
    case 0x2f: return shift ? '{' : '[';
    case 0x30: return shift ? '}' : ']';
    case 0x31: return shift ? '|' : '\\';
    case 0x33: return shift ? ':' : ';';
    case 0x34: return shift ? '"' : '\'';
    case 0x35: return shift ? '~' : '`';
    case 0x36: return shift ? '<' : ',';
    case 0x37: return shift ? '>' : '.';
    case 0x38: return shift ? '?' : '/';
    case 0x28: case 0x58: return '\n';       // Enter / keypad Enter
    default: return 0;
  }
}

// HID boot keyboard input report: [modifiers, reserved, k0..k5]. Only NEW
// key-downs count: a held key repeats in every report and would double letters.
static uint8_t g_hidPrev[6] = {0};
static void onHidReport(const uint8_t* data, size_t len) {
  if (len < 3) return;
  bool shift = (data[0] & 0x22) != 0;              // left/right shift
  const uint8_t* keys = data + 2;
  size_t nk = len - 2; if (nk > 6) nk = 6;
  for (size_t i = 0; i < nk; i++) {
    uint8_t k = keys[i];
    if (k == 0 || k == 1) continue;
    bool wasDown = false;
    for (size_t j = 0; j < 6; j++) if (g_hidPrev[j] == k) { wasDown = true; break; }
    if (wasDown) continue;
    char c = hidToChar(k, shift);
    if (c == '\n') flushBarcode();
    else if (c) { if (g_code.length() < 120) g_code += c; g_lastKeyMs = millis(); }
  }
  for (size_t j = 0; j < 6; j++) g_hidPrev[j] = (j < nk) ? keys[j] : 0;
}

static void hidNotifyCB(NimBLERemoteCharacteristic* ch, uint8_t* data, size_t len, bool) {
  RawRep r; r.handle = ch->getHandle();
  r.len = (uint8_t)(len > sizeof(r.d) ? sizeof(r.d) : len);
  memcpy(r.d, data, r.len);
  xQueueSend(g_rawQueue, &r, 0);
}

class HidClientCallbacks : public NimBLEClientCallbacks {
  void onConnect(NimBLEClient*) override { relayLogLine("[hid] connected"); }
  void onDisconnect(NimBLEClient* c) override {
    if (c == g_hidClient) {
      relayLogLine("[hid] disconnected");
      g_hidClient = nullptr; g_hidStreams = 0;
    }
  }
};
static HidClientCallbacks g_hidCb;

static bool connectHidScanner() {
  if (!g_hidConn) {
    g_hidConn = NimBLEDevice::createClient();
    g_hidConn->setClientCallbacks(&g_hidCb, false);
    g_hidConn->setConnectionParams(12, 12, 0, 150);
    g_hidConn->setConnectTimeout(10);
  }
  NimBLEClient* c = g_hidConn;
  if (!c->connect(g_hidTarget)) { relayLogLine("[hid] connect failed"); return false; }
  if (!c->secureConnection()) { relayLogLine("[hid] bond failed"); c->disconnect(); return false; }
  NimBLERemoteService* hid = c->getService(NimBLEUUID((uint16_t)0x1812));
  if (!hid) { relayLogLine("[hid] no HID service"); c->disconnect(); return false; }
  // Some HID devices withhold reports until the host reads the Report Map, and
  // will not use the Report characteristic until Protocol Mode is set to Report.
  NimBLERemoteCharacteristic* rmap = hid->getCharacteristic(NimBLEUUID((uint16_t)0x2A4B));
  if (rmap) rmap->readValue();
  NimBLERemoteCharacteristic* pmode = hid->getCharacteristic(NimBLEUUID((uint16_t)0x2A4E));
  if (pmode) { uint8_t one = 1; pmode->writeValue(&one, 1, false); }
  int subs = 0;
  for (auto ch : *hid->getCharacteristics(true)) {
    bool isReport  = ch->getUUID() == NimBLEUUID((uint16_t)0x2A4D);
    bool isBootKbd = ch->getUUID() == NimBLEUUID((uint16_t)0x2A22);
    if ((isReport || isBootKbd) && ch->canNotify() && ch->subscribe(true, hidNotifyCB)) subs++;
  }
  if (!subs) { relayLogLine("[hid] no notifiable report characteristics"); c->disconnect(); return false; }
  g_hidClient = c; g_hidStreams = subs;
  relayLogf("[hid] READY — %d report stream(s)", subs);
  return true;
}
