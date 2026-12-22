#pragma once

// ---- limits -------------------------------------------------------------
// A 24-bit EV1527 frame is ~50 timings; generous headroom for chattier remotes.
#define MAX_FLAT    768   // (level,duration) pairs after long-gap splitting
#define MAX_ITEMS   384   // RMT items = ceil(MAX_FLAT / 2)
#define RMT_CH      RMT_CHANNEL_0
// RMT duration fields are 15 bits (max 32767 µs). Split anything longer.
#define RMT_MAX_US  30000

// =============================================================================
// Transmit
// =============================================================================
static rmt_item32_t g_items[MAX_ITEMS];

// Expand alternating mark/space timings into RMT items, splitting any duration
// that overflows the peripheral's 15-bit field. Returns item count.
static size_t packItems(const uint16_t* timings, uint16_t n) {
  static uint8_t  lvl[MAX_FLAT];
  static uint16_t dur[MAX_FLAT];
  size_t f = 0;
  for (uint16_t i = 0; i < n && f < MAX_FLAT; i++) {
    if (timings[i] == 0) continue;
    const uint8_t level = (i % 2 == 0) ? 1 : 0;   // even index = mark (carrier on)
    uint32_t remaining = timings[i];
    while (remaining > 0 && f < MAX_FLAT) {
      const uint16_t chunk = remaining > RMT_MAX_US ? RMT_MAX_US : (uint16_t)remaining;
      lvl[f] = level; dur[f] = chunk; f++;
      remaining -= chunk;
    }
  }
  size_t items = 0;
  for (size_t i = 0; i < f && items < MAX_ITEMS; i += 2) {
    g_items[items].level0    = lvl[i];
    g_items[items].duration0 = dur[i];
    if (i + 1 < f) { g_items[items].level1 = lvl[i + 1]; g_items[items].duration1 = dur[i + 1]; }
    else           { g_items[items].level1 = 0;          g_items[items].duration1 = 0; }
    items++;
  }
  return items;
}

// delayMicroseconds is only reliable for short waits; inter-frame gaps are often
// 10 ms+. Split across delay()/delayMicroseconds() so both stay in their range.
static void waitUs(uint32_t us) {
  if (us >= 16000) { delay(us / 1000); us %= 1000; }
  if (us) delayMicroseconds(us);
}

// =============================================================================
// Learn — capture from the 433 MHz receiver and isolate one repeating frame
// =============================================================================
// A superheterodyne receiver with no transmitter in range outputs a continuous
// stream of noise, so the buffer is CIRCULAR: it keeps overwriting until the
// window closes, which means a button pressed at any point during the window
// survives. Pulses shorter than NOISE_FLOOR_US are dropped in the ISR — real
// OOK bit cells are hundreds of microseconds, and letting noise through fills
// the buffer before the button is ever pressed.
#define CAP_MAX          2048
#define NOISE_FLOOR_US   80
#define MIN_FRAME_PULSES 16

static volatile uint32_t g_capDur[CAP_MAX];
static volatile uint8_t  g_capLvlAfter[CAP_MAX];   // pin level AFTER this edge
static volatile uint32_t g_capTotal = 0;           // total edges (may exceed CAP_MAX)
static volatile uint32_t g_capLast  = 0;
static volatile bool     g_capOn    = false;

static void IRAM_ATTR rxIsr() {
  if (!g_capOn) return;
  const uint32_t now = micros();
  const uint32_t d   = now - g_capLast;
  if (d < NOISE_FLOOR_US) return;                  // ignore, do NOT advance g_capLast
  g_capLast = now;
  const uint32_t idx = g_capTotal % CAP_MAX;
  g_capDur[idx]      = d;
  g_capLvlAfter[idx] = (uint8_t)digitalRead(RF_RX_PIN);
  g_capTotal++;
}

// Chronological read of the circular buffer.
static uint32_t capCount() { return g_capTotal < CAP_MAX ? g_capTotal : CAP_MAX; }
static uint32_t capAt(uint32_t i, uint8_t* levelAfter) {
  const uint32_t base = g_capTotal < CAP_MAX ? 0 : (g_capTotal % CAP_MAX);
  const uint32_t idx  = (base + i) % CAP_MAX;
  if (levelAfter) *levelAfter = g_capLvlAfter[idx];
  return g_capDur[idx];
}

struct Segment { uint32_t start; uint16_t len; };

// Split the capture on long LOW gaps (the silence between frame repeats), then
// return the frame length that occurred most often. Requiring a repeat is the
// whole noise filter: random RF hash does not produce the same pulse count twice.
static bool analyseCapture(Segment* best, uint16_t* segCount, bool* repeated) {
  const uint32_t n = capCount();
  *segCount = 0; *repeated = false;
  if (n < MIN_FRAME_PULSES) return false;

  static Segment segs[64];
  uint16_t ns = 0;
  uint32_t start = 1;                              // entry 0 is a partial pulse
  for (uint32_t i = 1; i < n && ns < 64; i++) {
    uint8_t lvlAfter = 0;
    const uint32_t d = capAt(i, &lvlAfter);
    // A long pulse that ends with the line going HIGH was a LOW gap: frame boundary.
    if (d >= RF_SYNC_GAP_US && lvlAfter == 1) {
      if (i > start && (i - start) >= MIN_FRAME_PULSES) {
        segs[ns].start = start;
        segs[ns].len   = (uint16_t)min<uint32_t>(i - start, RF_MAX_TIMINGS);
        ns++;
      }
      start = i + 1;
    }
  }
  *segCount = ns;
  if (!ns) return false;

  // Most frequent length wins; ties break toward the longer frame.
  uint16_t bestLen = 0, bestCount = 0;
  for (uint16_t a = 0; a < ns; a++) {
    uint16_t c = 0;
    for (uint16_t b = 0; b < ns; b++) if (segs[b].len == segs[a].len) c++;
    if (c > bestCount || (c == bestCount && segs[a].len > bestLen)) { bestCount = c; bestLen = segs[a].len; }
  }
  for (uint16_t a = 0; a < ns; a++) {
    if (segs[a].len == bestLen) { *best = segs[a]; break; }
  }
  *repeated = bestCount >= 2;
  return true;
}
