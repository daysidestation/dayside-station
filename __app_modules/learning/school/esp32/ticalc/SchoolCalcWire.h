#pragma once

#include "TiLinkWire.h"

namespace schoolcalc_wire {

uint16_t crc16Ccitt(const uint8_t* bytes, size_t length);

DecodeStatus validateSchoolCalcEnvelope(const uint8_t* bytes, size_t length,
                                        const char expectedMagic[4],
                                        uint8_t expectedVersion = 1);

const char* decodeStatusText(DecodeStatus status);

}  // namespace schoolcalc_wire
