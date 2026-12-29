#pragma once

// barcode-relay — M5Stack ATOM Lite as a BLE HID *central* for a Zebra DS2278.
//
// The DS2278 is set to "HID Bluetooth Low Energy (Discoverable)" (PRG p.6-6), so
// it advertises as a standard BLE HID keyboard (service 0x1812, appearance 0x03C1).
// This firmware connects to it directly by MAC, bonds (LE Secure Connections /
// Just Works), subscribes to its HID input-report notifications, decodes the
// keystrokes into a barcode string (Enter-terminated), and relays each barcode
// over WiFi to the DaysideStation event bus as
//   {source:'barcode-relay', type:'scan', device:'ds2278', code, ts}
//
// Fill WiFi creds locally before flashing (committed with placeholders).

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <WebSocketsClient.h>
#include <ArduinoJson.h>
#include <FastLED.h>
#include <NimBLEDevice.h>
#include <time.h>

// ---------- config ----------
// All instance config (Wi-Fi creds, backend WS host/port/path, relay route,
// relay instance identity, scanner BLE identity) is CONFIG-DRIVEN from the
// household SSOT, NOT hardcoded here — see tools/gen-config.mjs, which
// generates include/config.h (gitignored) from data/household/config/barcode-relay.yml.
// `config.h` uses the stable hostname (daylightlocal.kckern.net), never a raw IP.
// Run gen-config before building; config.example.h documents the shape.
#include "config.h"    // GENERATED, gitignored — defines WIFI_SSID / WIFI_PASSWORD /
                        // WS_HOST / WS_PORT / WS_PATH / RELAY_ID / RELAY_LABEL /
                        // RELAY_ROUTE / NUTRIBOT_USER_ID / NUTRIBOT_CONVERSATION_ID /
                        // SCANNER_MAC / SCANNER_NAME

#define LED_PIN 27
static CRGB led[1];
static void setLed(const CRGB& c){ led[0]=c; FastLED.show(); }

// ---------- net ----------
static WiFiUDP udp; static IPAddress g_bcast; static const uint16_t LOG_PORT=9999;
static WebSocketsClient ws; static volatile bool wsConnected=false;
static WebServer http(80);   // ad-hoc health endpoint: GET / or /status -> JSON

// ---------- status (for the /status endpoint) ----------
static char g_lastCode[128]={0};           // most recent barcode ("" = none yet)
static uint32_t g_lastScanMs=0;            // millis() of last scan (0 = never)
static time_t g_lastScanEpoch=0;           // wall-clock of last scan (0 = unknown)
static uint32_t g_scanCount=0;             // scans since boot

static void logf(const char* fmt, ...){
  char b[240]; va_list ap; va_start(ap,fmt); vsnprintf(b,sizeof(b),fmt,ap); va_end(ap);
  Serial.println(b);
  if(WiFi.status()==WL_CONNECTED){ udp.beginPacket(g_bcast,LOG_PORT); udp.write((const uint8_t*)b,strlen(b)); udp.write((const uint8_t*)"\n",1); udp.endPacket(); }
}


static void wsEvent(WStype_t t, uint8_t*, size_t){
  if(t==WStype_CONNECTED){ wsConnected=true; logf("[ws] connected"); }
  else if(t==WStype_DISCONNECTED){ wsConnected=false; logf("[ws] disconnected"); }
}

#include "ScannerHid.h"

// ---------- /status HTTP endpoint ----------
static bool clockSynced(){ return time(nullptr) > 1600000000; } // NTP has landed if epoch is post-2020
static String isoUTC(time_t t){ struct tm tm; gmtime_r(&t,&tm); char b[25]; strftime(b,sizeof(b),"%Y-%m-%dT%H:%M:%SZ",&tm); return String(b); }

// GET / or /status -> a JSON snapshot answering: are you up? listening (ws+ble)?
// what/when was the last scan? Ping from anywhere on the LAN:
//   curl http://<device-ip>/status   (or just open it in a browser)
static void handleStatus(){
  JsonDocument d;
  d["device"]  = "barcode-relay";
  d["up_s"]    = (uint32_t)(millis()/1000);
  if(clockSynced()) d["now"] = isoUTC(time(nullptr));

  JsonObject w = d["wifi"].to<JsonObject>();
  w["connected"] = WiFi.status()==WL_CONNECTED;
  w["ip"]        = WiFi.localIP().toString();
  w["rssi"]      = (int)WiFi.RSSI();

  JsonObject s = d["ws"].to<JsonObject>();       // the DaysideStation event bus
  s["connected"] = (bool)wsConnected;
  s["host"]      = WS_HOST;
  s["port"]      = WS_PORT;

  JsonObject b = d["ble"].to<JsonObject>();       // the DS2278 scanner link
  b["connected"] = (bool)g_connected;
  b["scanner"]   = SCANNER_MAC;
  b["streams"]   = g_streams;
  if(g_connected && g_client) b["rssi"] = g_client->getRssi();

  d["scan_count"] = g_scanCount;
  if(g_lastScanMs){
    JsonObject ls = d["last_scan"].to<JsonObject>();
    ls["code"]   = g_lastCode;
    ls["ago_s"]  = (uint32_t)((millis()-g_lastScanMs)/1000);
    if(g_lastScanEpoch>1600000000) ls["at"] = isoUTC(g_lastScanEpoch);
  } else {
    d["last_scan"] = nullptr;                      // never scanned since boot
  }

  String out; serializeJsonPretty(d,out);
  http.sendHeader("Access-Control-Allow-Origin","*");
  http.send(200,"application/json",out);
}

static void ownerSetup(){
  Serial.begin(115200); delay(150);
  Serial.println("\n[barcode-relay BLE-HID central] boot");
  FastLED.addLeds<SK6812,LED_PIN,GRB>(led,1); FastLED.setBrightness(60); setLed(CRGB(20,0,0));

  g_bcQueue = xQueueCreate(8, 128);
  g_rawQueue = xQueueCreate(32, sizeof(RawRep));

  // BLE first (coex), then WiFi
  NimBLEDevice::init("barcode-relay");
  NimBLEDevice::setPower(ESP_PWR_LVL_P9);
  NimBLEDevice::setSecurityAuth(true, false, true); // bond, no MITM, SC
  NimBLEDevice::setSecurityIOCap(BLE_HS_IO_NO_INPUT_OUTPUT); // Just Works

  WiFi.mode(WIFI_STA); WiFi.begin(WIFI_SSID,WIFI_PASSWORD);
  uint32_t t0=millis(); while(WiFi.status()!=WL_CONNECTED && millis()-t0<15000){ delay(300); Serial.print("."); }
  if(WiFi.status()==WL_CONNECTED){
    g_bcast=WiFi.localIP(); g_bcast[3]=255;
    configTime(0, 0, "pool.ntp.org", "time.google.com"); // UTC, for last_scan timestamps
    logf("[wifi] %s -> ws %s:%u, http :80/status, udp log :9999", WiFi.localIP().toString().c_str(), WS_HOST, WS_PORT);
  }
  ws.begin(WS_HOST, WS_PORT, WS_PATH); ws.onEvent(wsEvent); ws.setReconnectInterval(4000);

  // ad-hoc health endpoint — pingable from anywhere on the LAN
  http.on("/", handleStatus);
  http.on("/status", handleStatus);
  http.onNotFound([](){ http.send(404,"text/plain","barcode-relay: GET /status\n"); });
  http.begin();

  startScan();
}

static void relay(const char* code){
  logf("[barcode] %s (ws=%d)", code, wsConnected);
  // record for /status regardless of ws state (so the endpoint reflects the real last read)
  strncpy(g_lastCode, code, sizeof(g_lastCode)-1); g_lastCode[sizeof(g_lastCode)-1]=0;
  g_lastScanMs = millis(); g_lastScanEpoch = clockSynced()? time(nullptr) : 0; g_scanCount++;
  if(wsConnected){
    JsonDocument d;
    d["source"] = "barcode-relay";
    d["type"] = "scan";
    d["device"] = RELAY_ID;
    d["route"] = RELAY_ROUTE;
    d["label"] = RELAY_LABEL;
    d["code"] = code;
    d["ts"] = (uint32_t)millis();
    String out; serializeJson(d,out); ws.sendTXT(out);
    setLed(CRGB::Blue); delay(60); setLed(g_connected?CRGB::Green:CRGB(20,10,0));
  }
}

static void ownerLoop(){
  ws.loop();
  http.handleClient();

  if(g_doConnect){ g_doConnect=false; if(!connectTarget()){ delay(800); startScan(); } }

  RawRep r;
  while(xQueueReceive(g_rawQueue, &r, 0) == pdTRUE){
    char hex[96]; int o=0;
    for(int i=0;i<r.len && o<90;i++) o+=snprintf(hex+o,sizeof(hex)-o,"%02x ",r.d[i]);
    logf("[hid] h=%u len=%u %s", r.handle, r.len, hex);
    onHidReport(r.d, r.len);
  }

  // no terminator over BLE HID: flush the barcode once input goes idle
  if(g_code.length() && (millis()-g_lastKeyMs) > CODE_GAP_MS) flushCode();

  char buf[128];
  while(xQueueReceive(g_bcQueue, buf, 0) == pdTRUE) relay(buf);

  static uint32_t hb=0; if(millis()-hb>5000){ hb=millis(); logf("[hb] up %us ws=%d ble=%d", millis()/1000, wsConnected, g_connected); }
}
