#pragma once

// Physical top-to-bottom channel order. Row 9 sits nearest the timing track.
// Each entry: which of the two bytes carries it, and the bit within that byte.
struct RowBit { const char *label; uint8_t byteIdx; uint8_t mask; };
static const RowBit ROWS[12] = {
  {"12", 0, 0x01}, {"11", 0, 0x02}, {"0", 0, 0x04},
  {"1",  0, 0x08}, {"2",  0, 0x10}, {"3", 0, 0x40},
  {"4",  1, 0x01}, {"5",  1, 0x02}, {"6", 1, 0x04},
  {"7",  1, 0x08}, {"8",  1, 0x10}, {"9", 1, 0x40},
};

// Pack one column into a 12-bit mask in the physical order above:
// bit0 = row 12 (far edge) ... bit11 = row 9 (strobe edge).
static uint16_t packColumn(uint8_t b1, uint8_t b2) {
  const uint8_t pair[2] = { b1, b2 };
  uint16_t bits = 0;
  for (uint8_t i = 0; i < 12; i++) {
    if (pair[ROWS[i].byteIdx] & ROWS[i].mask) bits |= (uint16_t)1 << i;
  }
  return bits;
}
