#include "SchoolCalcWire.h"

#include <string.h>

namespace schoolcalc_wire {

uint16_t crc16Ccitt(const uint8_t* bytes, size_t length) {
  uint16_t crc = 0xFFFF;
  for (size_t index = 0; index < length; ++index) {
    crc ^= static_cast<uint16_t>(bytes[index]) << 8;
    for (uint8_t bit = 0; bit < 8; ++bit) {
      crc = (crc & 0x8000) != 0
        ? static_cast<uint16_t>((crc << 1) ^ 0x1021)
        : static_cast<uint16_t>(crc << 1);
    }
  }
  return crc;
}

DecodeStatus validateSchoolCalcEnvelope(const uint8_t* bytes, size_t length,
                                        const char expectedMagic[4],
                                        uint8_t expectedVersion) {
  if (bytes == nullptr || expectedMagic == nullptr || length < 9) return DecodeStatus::Truncated;
  if (memcmp(bytes, expectedMagic, 4) != 0) return DecodeStatus::WrongMagic;
  if (bytes[4] != expectedVersion) return DecodeStatus::UnsupportedVersion;
  const uint16_t bodyLength = static_cast<uint16_t>(bytes[5] | (static_cast<uint16_t>(bytes[6]) << 8));
  if (length != static_cast<size_t>(bodyLength) + 9) return DecodeStatus::InvalidEnvelopeLength;
  const uint16_t expectedCrc = static_cast<uint16_t>(
    bytes[length - 2] | (static_cast<uint16_t>(bytes[length - 1]) << 8));
  return crc16Ccitt(bytes, length - 2) == expectedCrc ? DecodeStatus::Ok : DecodeStatus::Checksum;
}

const char* decodeStatusText(DecodeStatus status) {
  switch (status) {
    case DecodeStatus::Ok: return "ok";
    case DecodeStatus::Truncated: return "truncated";
    case DecodeStatus::TrailingBytes: return "trailing bytes";
    case DecodeStatus::OutputTooSmall: return "output too small";
    case DecodeStatus::InvalidName: return "invalid variable name";
    case DecodeStatus::InvalidPadding: return "invalid variable header padding";
    case DecodeStatus::InvalidStringLength: return "invalid TI string length";
    case DecodeStatus::WrongMagic: return "wrong SchoolCalc magic";
    case DecodeStatus::UnsupportedVersion: return "unsupported SchoolCalc version";
    case DecodeStatus::InvalidEnvelopeLength: return "invalid declared length";
    case DecodeStatus::Checksum: return "checksum failed";
  }
  return "unknown";
}

}  // namespace schoolcalc_wire
