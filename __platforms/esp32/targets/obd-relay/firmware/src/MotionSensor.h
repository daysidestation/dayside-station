#pragma once

static MEMS_I2C* g_mems = nullptr;
static bool g_memsReady = false;

/** Bring the motion sensor up. Safe to call when absent — leaves g_memsReady false. */
static void memsInit() {
#ifdef USE_FREEMATICS
  if (g_memsReady) return;
  g_mems = new ICM_42627;
  if (g_mems->begin()) { g_memsReady = true; relayLogLine("[mems] ICM-42627 ready"); return; }
  delete g_mems;
  g_mems = new ICM_20948_I2C;
  if (g_mems->begin()) { g_memsReady = true; relayLogLine("[mems] ICM-20948 ready"); return; }
  delete g_mems;
  g_mems = nullptr;
  relayLogLine("[mems] no motion sensor");
#endif
}
