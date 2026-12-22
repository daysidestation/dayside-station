#pragma once
#include <Preferences.h>
#include <vector>

// The timing tables are private provisioning, not firmware constants.
// Keep the owning buffers alive as long as the command table.
struct StoredCode {
  String name;
  std::vector<uint16_t> timings;
};

static std::vector<StoredCode> storage;
#ifdef RF_MAX_TIMINGS
static std::vector<RfCode> RF_CODES;
#define RF_CODE_COUNT int(RF_CODES.size())
#else
static std::vector<IrCode> IR_CODES;
#define IR_CODE_COUNT int(IR_CODES.size())
#endif

static bool loadCodes(Preferences& store) {
  uint8_t count = store.getUChar("count");
  if (!count) return false;
  storage.resize(count);
#ifdef RF_MAX_TIMINGS
  RF_CODES.clear();
#else
  IR_CODES.clear();
#endif
  for (int i = 0; i < count; ++i) {
    auto& code = storage[i];
    String index(i);
    code.name = store.getString(("name" + index).c_str());
    String key = "data" + index;
    size_t bytes = store.getBytesLength(key.c_str());
    if (!code.name.length() || bytes < 4 || bytes % 2) return false;
#ifdef RF_MAX_TIMINGS
    if (bytes / 2 > RF_MAX_TIMINGS) return false;
#else
    if (bytes / 2 > 256) return false;
#endif
    code.timings.resize(bytes / 2);
    auto data = code.timings.data();
    if (store.getBytes(key.c_str(), data, bytes) != bytes) return false;
    for (auto us : code.timings) if (!us) return false;
    uint16_t len = code.timings.size();
#ifdef RF_MAX_TIMINGS
    uint16_t repeats = store.getUShort(("repeats" + index).c_str(), 8);
    uint16_t gap = store.getUShort(("gap" + index).c_str(), 10000);
    RF_CODES.push_back({code.name.c_str(), data, len, repeats, gap});
#else
    IR_CODES.push_back({code.name.c_str(), data, len});
#endif
  }
  return true;
}
