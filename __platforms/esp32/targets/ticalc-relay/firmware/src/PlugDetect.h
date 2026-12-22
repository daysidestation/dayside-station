#pragma once

static bool plugDetectConfigured() {
  return PLUG_DETECT_PIN >= 0;
}

static bool readPlugDetect() {
#if PLUG_DETECT_PIN >= 0
  const bool high = digitalRead(PLUG_DETECT_PIN) == HIGH;
  return PLUG_DETECT_ACTIVE_HIGH ? high : !high;
#else
  return false;
#endif
}
