#pragma once

struct BuzzStep {
  uint16_t tone;   // Hz; passive only. 0 = use the plain gated drive
  uint16_t ms;     // sound for this long
  uint16_t gap;    // then stay silent this long
};

static const int BUZZER_LEDC_CHANNEL = 0;   // nothing else here uses LEDC

// Non-blocking sequencer. Everything is advanced from loop(); nothing here may
// delay(), because a delay would stall the UART drain.
static const BuzzStep *seqSteps = nullptr;
static uint8_t  seqLen   = 0;
static uint8_t  seqIdx   = 0;
static bool     seqOn    = false;   // currently sounding (vs in the gap)
static uint32_t seqNextMs = 0;
static uint32_t cBeeps   = 0;       // patterns played

static void toneOn(uint16_t tone) {
#if BUZZER_PASSIVE
  if (tone > 0) { ledcWriteTone(BUZZER_LEDC_CHANNEL, tone); return; }
#else
  (void)tone;
#endif
  ledcWrite(BUZZER_LEDC_CHANNEL, BUZZER_DUTY);
}

static void toneOff() { ledcWrite(BUZZER_LEDC_CHANNEL, 0); }

static void buzzerInit() {
  ledcSetup(BUZZER_LEDC_CHANNEL, BUZZER_FREQ_HZ, 8);
  ledcAttachPin(BUZZER_PIN, BUZZER_LEDC_CHANNEL);
  toneOff();
}

// A new pattern preempts whatever is playing: the newest event is the one the
// person in the room cares about, and queueing patterns would let a backlog of
// beeps outlive the thing that caused them.
static void buzzerPlay(const BuzzStep *steps, uint8_t len) {
  if (!steps || !len) return;
  seqSteps = steps;
  seqLen   = len;
  seqIdx   = 0;
  seqOn    = true;
  seqNextMs = millis() + steps[0].ms;
  toneOn(steps[0].tone);
  cBeeps++;
}

static void buzzerService() {
  if (!seqSteps) return;
  if ((int32_t)(millis() - seqNextMs) < 0) return;   // rollover-safe

  if (seqOn) {
    toneOff();
    seqOn = false;
    if (seqSteps[seqIdx].gap) { seqNextMs = millis() + seqSteps[seqIdx].gap; return; }
  }
  if (++seqIdx >= seqLen) { seqSteps = nullptr; seqLen = 0; return; }
  seqOn = true;
  seqNextMs = millis() + seqSteps[seqIdx].ms;
  toneOn(seqSteps[seqIdx].tone);
}
