#pragma once

// M5 ATOM Lite HY2.0: yellow = GPIO26 (SDA), white = GPIO32 (SCL).
// RFID2 U031-B (WS1850S) responds at 7-bit I2C address 0x28.
static constexpr int RFID_SDA = 26;
static constexpr int RFID_SCL = 32;
static constexpr uint8_t RFID_ADDR = 0x28;
static constexpr uint32_t PROBE_INTERVAL_MS = 2000;

static bool readerPresent = false;
static uint8_t readerI2cError = 255;
static uint32_t lastProbeMs = 0;
static uint32_t probeCount = 0;

static void probeReader() {
  Wire.beginTransmission(RFID_ADDR);
  const uint8_t error = Wire.endTransmission();
  const bool present = error == 0;
  if (probeCount == 0 || present != readerPresent || error != readerI2cError) {
    Serial.printf("[rfid2] i2c=0x%02x present=%d error=%u\n", RFID_ADDR, present, error);
  }
  readerPresent = present;
  readerI2cError = error;
  lastProbeMs = millis();
  ++probeCount;
}
