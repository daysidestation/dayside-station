#pragma once

// ---- BLE state ----------------------------------------------------------
#if SCALE_ENABLED
static NimBLEAdvertisedDevice* g_advDevice = nullptr;
static volatile bool g_doConnect = false;
static bool g_bleConnected = false;
static NimBLEClient* g_client = nullptr;
// ONE client object per peer, created once and reused for every reconnect
// (connect() drops the previous attribute tree by default). These used to be
// createClient()'d per attempt and never deleted: each gun or scale reconnect
// leaked the client plus its discovered services, ~1.5-4 KB measured. After
// ~12 h the internal heap was gone, the WiFi driver failed to allocate a timer
// on a beacon timeout (cnx_beacon_timeout_process -> ets_timer_setfn ->
// ESP_ERROR_CHECK), and the board panicked -- twice a day, every day.
static NimBLEClient* g_scaleConn = nullptr;
#endif

static bool g_scanActive = false;
#if SCALE_ENABLED
// When the scale was last seen. Nonzero at boot because there is no scale yet;
// drives the scan backoff so an absent scale stops monopolising the antenna.
static uint32_t g_scaleAbsentSinceMs = 1;

#include "ScaleFrame.h"
#endif

#if BARCODE_ENABLED
#include "KitchenHid.h"
#endif  // BARCODE_ENABLED

// ---- BLE scan callback --------------------------------------------------
class ScanCallbacks : public NimBLEAdvertisedDeviceCallbacks {
  void onResult(NimBLEAdvertisedDevice* d) override {
    NimBLEAdvertisedDevice& dev = *d;
#if BARCODE_ENABLED
    // The DS2278 advertises the standard HID service (0x1812). Claim it here so
    // one scan feeds both connections; the scale and the scanner are found by
    // the same sweep instead of competing for the radio.
    //
    // A CONFIGURED MAC IS AUTHORITATIVE — it is the whole match, not one clause of
    // an OR. This used to fall through to "…|| advertises 0x1812 || name contains
    // BARCODE_NAME", which meant pinning the address bought nothing: the first
    // BLE HID keyboard to advertise anywhere near the kitchen was adopted and the
    // real scanner was then locked out by the `!g_hidClient` guard. Only with
    // `mac: ""` (adopt-by-name, for bring-up before the LE address is known) do
    // the loose clauses apply.
    const bool macPinned = BARCODE_MAC[0] != 0;
    bool hidMatch = macPinned
      ? (dev.getAddress().toString() == BARCODE_MAC)
      : (dev.isAdvertisingService(NimBLEUUID((uint16_t)0x1812))
         || (dev.haveName() && String(dev.getName().c_str()).indexOf(BARCODE_NAME) >= 0));
    if (!g_hidClient && hidMatch) {
      relayLogf("[hid] found %s", dev.getAddress().toString().c_str());
      NimBLEDevice::getScan()->stop();
      g_scanActive = false;
      delete g_hidTarget;
      g_hidTarget = new NimBLEAdvertisedDevice(dev);
      g_doHidConnect = true;
      return;
    }
#endif
#if SCALE_ENABLED
    bool nameMatch = dev.haveName() && dev.getName() == SCALE_MATCH_NAME;
    bool svcMatch  = dev.isAdvertisingService(NimBLEUUID(SCALE_SERVICE_UUID));
    if (!g_bleConnected && !g_doConnect && (nameMatch || svcMatch)) {
      relayLogf("[ble] found %s (%s)", dev.getName().c_str(), dev.getAddress().toString().c_str());
      NimBLEDevice::getScan()->stop();
      g_scanActive = false;
      delete g_advDevice;
      g_advDevice = new NimBLEAdvertisedDevice(dev);
      g_doConnect = true;
      return;
    }
#endif
  }
};
// One instance for the life of the board: NimBLE never frees the callbacks
// object it is handed, so the old per-startScan() `new` leaked on every restart.
static ScanCallbacks g_scanCb;

#if SCALE_ENABLED
class ClientCallbacks : public NimBLEClientCallbacks {
  void onConnect(NimBLEClient*) override {}
  void onDisconnect(NimBLEClient* c) override {
    if (c == g_client) {
      relayLogLine("[ble] scale disconnected");
      g_bleConnected=false; g_client=nullptr;
      g_scaleAbsentSinceMs = millis() ? millis() : 1;   // starts the backoff clock
    }
  }
};
static ClientCallbacks g_clientCb;

static bool connectToScale() {
  if (!g_scaleConn) {
    g_scaleConn = NimBLEDevice::createClient();
    g_scaleConn->setClientCallbacks(&g_clientCb, false);
  }
  // A link we lost track of: drop it and let the next sweep find the scale
  // again. Connecting over it would race its onDisconnect against g_client.
  if (g_scaleConn->isConnected()) { g_scaleConn->disconnect(); return false; }
  g_client = g_scaleConn;
  if (!g_client->connect(g_advDevice)) { relayLogLine("[ble] scale connect failed"); return false; }
  NimBLERemoteService* svc = g_client->getService(SCALE_SERVICE_UUID);
  if (!svc) { relayLogLine("[ble] scale service missing"); g_client->disconnect(); return false; }
  NimBLERemoteCharacteristic* chr = svc->getCharacteristic(SCALE_NOTIFY_UUID);
  if (!chr || !chr->canNotify()) { relayLogLine("[ble] scale notify char missing"); g_client->disconnect(); return false; }
  chr->subscribe(true, onNotify);
  // Relax the BLE connection interval before declaring success. The default
  // fast interval (7.5-30 ms) keeps the BLE radio busy enough to starve the
  // Classic-BT barcode link on this shared antenna — the scanner then drops
  // with ACL reason 0x08 and beeps on every reconnect. A kitchen scale does not
  // need sub-100 ms latency: 100-160 ms still feels instant on the display and
  // frees a large slice of radio time for Classic.
  //   min/max in 1.25 ms units, timeout in 10 ms units.
  // NimBLE's updateConnParams() returns void — the peer's answer arrives later as
  // a connection-update event, so there is nothing to branch on here.
  g_client->updateConnParams(80, 128, 0, 600);
  relayLogLine("[ble] scale conn interval requested 100-160 ms");
  relayLogLine("[ble] subscribed to scale");
  g_bleConnected = true;
  g_scaleAbsentSinceMs = 0;      // present again: leave backoff
  return true;
}
#endif
