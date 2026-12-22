#pragma once

static IRsend irsend(IR_PIN);         // onboard IR LED, non-inverted, modulation on

// sendRaw wants a non-const uint16_t*; our tables are const, so copy to a small
// stack buffer. Codes are ~75 durations max — 256 is comfortable headroom.
static bool transmitRaw(const IrCode* code) {
  if (!code || code->len == 0 || code->len > 256) return false;
  uint16_t buf[256];
  for (uint16_t i = 0; i < code->len; i++) buf[i] = code->data[i];
  setLed(CRGB::Blue);
  irsend.sendRaw(buf, code->len, IR_CARRIER_KHZ);
  return true;
}
