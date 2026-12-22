#pragma once

static volatile int g_streams=0;           // # of subscribed HID report streams

// completed barcodes handed from the BLE task to loop() for WS send
static QueueHandle_t g_bcQueue;
// raw HID reports handed from the BLE task to loop() for logging/decoding
struct RawRep { uint16_t handle; uint8_t len; uint8_t d[40]; };
static QueueHandle_t g_rawQueue;

// ---------- HID keycode -> ASCII (US layout) ----------
static char hidToChar(uint8_t k, bool shift){
  if(k>=0x04 && k<=0x1d){ char c='a'+(k-0x04); return shift ? (char)(c-32) : c; } // a-z
  if(k>=0x1e && k<=0x26){ const char* n="123456789"; const char* s="!@#$%^&*("; return shift ? s[k-0x1e] : n[k-0x1e]; }
  if(k==0x27) return shift ? ')' : '0';
  switch(k){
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
    case 0x28: case 0x58: return '\n'; // Enter / keypad Enter
    default: return 0;
  }
}

// ---------- barcode assembly from HID reports ----------
static String g_code;
static uint8_t g_prev[6] = {0};
static uint32_t g_lastKeyMs = 0;          // when the last character arrived
static const uint32_t CODE_GAP_MS = 150;  // flush after this idle gap (no terminator over BLE HID)

static void flushCode(){
  if(g_code.length()){
    char buf[128]; strncpy(buf, g_code.c_str(), sizeof(buf)-1); buf[sizeof(buf)-1]=0;
    xQueueSend(g_bcQueue, buf, 0);
    g_code = "";
  }
}

// HID boot keyboard input report: [modifiers, reserved, k0..k5]
static void onHidReport(const uint8_t* data, size_t len){
  if(len < 3) return;
  uint8_t mods = data[0];
  bool shift = (mods & 0x22) != 0; // L/R shift
  const uint8_t* keys = data + 2;
  size_t nk = len - 2; if(nk > 6) nk = 6;
  // register keys present now that were not in the previous report (new key-downs)
  for(size_t i=0;i<nk;i++){
    uint8_t k = keys[i];
    if(k==0 || k==1) continue;
    bool wasDown=false;
    for(size_t j=0;j<6;j++){ if(g_prev[j]==k){ wasDown=true; break; } }
    if(wasDown) continue;
    char c = hidToChar(k, shift);
    if(c=='\n') flushCode();
    else if(c){ g_code += c; g_lastKeyMs = millis(); }
  }
  for(size_t j=0;j<6;j++) g_prev[j] = (j<nk)? keys[j] : 0;
}

static void notifyCB(NimBLERemoteCharacteristic* ch, uint8_t* data, size_t len, bool){
  RawRep r; r.handle = ch->getHandle(); r.len = len>40?40:len; memcpy(r.d, data, r.len);
  xQueueSend(g_rawQueue, &r, 0);
}

// ---------- BLE central ----------
static volatile bool g_doConnect=false;
static volatile bool g_connected=false;
static NimBLEAdvertisedDevice* g_target=nullptr;
static NimBLEClient* g_client=nullptr;   // live handle for on-demand RSSI

class ScanCB : public NimBLEAdvertisedDeviceCallbacks {
  void onResult(NimBLEAdvertisedDevice* d) override {
    bool match = d->getAddress().toString() == SCANNER_MAC;
    if(!match && d->haveServiceUUID() && d->isAdvertisingService(NimBLEUUID((uint16_t)0x1812))) match=true;
    if(!match && d->haveName() && String(d->getName().c_str()).indexOf(SCANNER_NAME) >= 0) match=true;
    if(match){
      logf("[ble] found %s rssi=%d", d->getAddress().toString().c_str(), d->getRSSI());
      NimBLEDevice::getScan()->stop();
      g_target = new NimBLEAdvertisedDevice(*d);
      g_doConnect = true;
    }
  }
};

class ClientCB : public NimBLEClientCallbacks {
  void onConnect(NimBLEClient*) override { logf("[ble] connected"); }
  void onDisconnect(NimBLEClient*) override {
    g_connected=false; g_client=nullptr; g_streams=0; logf("[ble] disconnected"); setLed(CRGB(20,10,0));
  }
};
static ClientCB g_clientCB;

static bool connectTarget(){
  NimBLEClient* c = NimBLEDevice::getClientListSize() ? NimBLEDevice::getDisconnectedClient() : nullptr;
  if(!c) c = NimBLEDevice::createClient();
  c->setClientCallbacks(&g_clientCB, false);
  c->setConnectionParams(12,12,0,150);
  c->setConnectTimeout(10);
  if(!c->connect(g_target)){ logf("[ble] connect failed"); return false; }
  if(!c->secureConnection()){ logf("[ble] secureConnection(bond) failed"); c->disconnect(); return false; }
  logf("[ble] bonded; discovering HID service 0x1812");
  NimBLERemoteService* hid = c->getService(NimBLEUUID((uint16_t)0x1812));
  if(!hid){ logf("[ble] no HID service"); c->disconnect(); return false; }

  // HID Information (0x2A4A)
  NimBLERemoteCharacteristic* hinfo = hid->getCharacteristic(NimBLEUUID((uint16_t)0x2A4A));
  if(hinfo){ std::string v=hinfo->readValue(); logf("[ble] HID info len=%u", (unsigned)v.size()); }
  // Report Map (0x2A4B) — some devices won't stream until the host reads it
  NimBLERemoteCharacteristic* rmap = hid->getCharacteristic(NimBLEUUID((uint16_t)0x2A4B));
  if(rmap){ std::string v=rmap->readValue(); logf("[ble] read ReportMap len=%u", (unsigned)v.size()); }
  // Protocol Mode (0x2A4E): force Report Protocol (1) so the Report char streams
  NimBLERemoteCharacteristic* pmode = hid->getCharacteristic(NimBLEUUID((uint16_t)0x2A4E));
  if(pmode){
    uint8_t before = pmode->canRead()? (uint8_t)pmode->readValue<uint8_t>() : 255;
    uint8_t one=1; pmode->writeValue(&one,1,false);
    logf("[ble] ProtocolMode was=%u -> set Report(1)", before);
  } else logf("[ble] no ProtocolMode char");

  int subs=0;
  for(auto ch : *hid->getCharacteristics(true)){
    // subscribe to every notifiable Report (0x2A4D) + boot keyboard input (0x2A22)
    bool isReport = ch->getUUID() == NimBLEUUID((uint16_t)0x2A4D);
    bool isBootKbd = ch->getUUID() == NimBLEUUID((uint16_t)0x2A22);
    if((isReport||isBootKbd) && ch->canNotify()){
      int rid=-1, rtype=-1;
      NimBLERemoteDescriptor* rr = ch->getDescriptor(NimBLEUUID((uint16_t)0x2908));
      if(rr){ std::string v=rr->readValue(); if(v.size()>=2){ rid=(uint8_t)v[0]; rtype=(uint8_t)v[1]; } }
      if(ch->subscribe(true, notifyCB)){ subs++; logf("[ble] sub %s reportId=%d type=%d", ch->getUUID().toString().c_str(), rid, rtype); }
    }
  }
  if(subs==0){ logf("[ble] no notifiable HID report chars"); c->disconnect(); return false; }
  g_client=c; g_streams=subs; g_connected=true; setLed(CRGB::Green);
  logf("[ble] READY — %d report streams; scan a barcode", subs);
  return true;
}

static void startScan(){
  NimBLEScan* s = NimBLEDevice::getScan();
  s->setAdvertisedDeviceCallbacks(new ScanCB(), false);
  s->setActiveScan(true);
  s->setInterval(45); s->setWindow(45);
  s->start(0, nullptr, false);
  logf("[ble] scanning for %s / %s ...", SCANNER_MAC, SCANNER_NAME);
}
