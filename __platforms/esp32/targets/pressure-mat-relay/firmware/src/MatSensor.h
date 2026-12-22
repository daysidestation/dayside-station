#pragma once

static float samples[SMOOTHING_FRAMES] = {};
static uint8_t sampleIndex = 0;
static uint8_t sampleCount = 0;

static float readFrameVoltage() {
  uint32_t raw = 0;
  for (int i = 0; i < RAW_SAMPLES_PER_FRAME; ++i) {
    raw += analogRead(SENSOR_PIN);
  }
  // Keep ASC's published conversion rather than analogReadMilliVolts(). Their
  // sensitivity presets and the factory serial firmware are expressed on this
  // raw 12-bit/3.3 V scale (the attached unloaded mat reads ~2.73 V here).
  return (raw / (float)RAW_SAMPLES_PER_FRAME) * (3.3f / 4095.0f);
}

static float smooth(float frame) {
  samples[sampleIndex] = frame;
  sampleIndex = (sampleIndex + 1) % SMOOTHING_FRAMES;
  if (sampleCount < SMOOTHING_FRAMES) sampleCount++;
  float total = 0.0f;
  for (uint8_t i = 0; i < sampleCount; ++i) total += samples[i];
  return total / sampleCount;
}
