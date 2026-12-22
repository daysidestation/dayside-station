import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { RenphoJumpropeDecoder } from "../src/decoders/jumprope.mjs";

describe('RenphoJumpropeDecoder', () => {
  let decoder;

  beforeEach(() => {
    decoder = new RenphoJumpropeDecoder();
  });

  describe('direction-agnostic revolution detection', () => {
    it('counts revolutions when counter increases', () => {
      // First packet establishes baseline
      const result1 = decoder.processPacket(createPacket(0));
      assert.equal(result1.revolutions, 0);

      const result2 = decoder.processPacket(createPacket(5));
      assert.equal(result2.revolutions, 5);

      const result3 = decoder.processPacket(createPacket(8));
      assert.equal(result3.revolutions, 8);
    });

    it('counts revolutions when counter decreases (countdown mode)', () => {
      // Start at 100 (countdown game)
      const result1 = decoder.processPacket(createPacket(100));
      assert.equal(result1.revolutions, 0);

      // Count down
      const result2 = decoder.processPacket(createPacket(98));
      assert.equal(result2.revolutions, 2);

      const result3 = decoder.processPacket(createPacket(95));
      assert.equal(result3.revolutions, 5);
    });

    it('caps large jumps to prevent mode-switch spikes', () => {
      decoder.processPacket(createPacket(10));
      // Simulate mode switch (counter jumps from 10 to 500)
      const result = decoder.processPacket(createPacket(500));
      // Should count as 1, not 490
      assert.equal(result.revolutions, 1);
    });

    it('handles counter rollover at 250 boundary (Bug 08 fix)', () => {
      // Build up to near rollover point
      decoder.processPacket(createPacket(245));
      const before = decoder.processPacket(createPacket(249));
      assert.equal(before.revolutions, 4); // 245 -> 249 = 4 jumps

      // Rollover: 249 -> 2 (crossed 251 boundary - counter wraps at 251)
      // delta = |2 - 249| = 247, complement = 251 - 247 = 4
      const after = decoder.processPacket(createPacket(2));
      assert.equal(after.revolutions, 8); // 4 + 4 = 8 total jumps
    });

    it('accumulates correctly across multiple rollovers (Bug 08 - the main fix)', () => {
      // Start at 240
      decoder.processPacket(createPacket(240));

      // Jump to 248 (8 jumps)
      decoder.processPacket(createPacket(248));
      assert.equal(decoder.getRevolutions(), 8);

      // Rollover 1: 248 -> 5 (delta=243, complement=251-243=8)
      // 248 > 200 (near high), 5 < 50 (near low) → rollover detected
      decoder.processPacket(createPacket(5));
      assert.equal(decoder.getRevolutions(), 16); // 8 + 8 = 16

      // Continue counting: 5 -> 50 (45 jumps)
      decoder.processPacket(createPacket(50));
      assert.equal(decoder.getRevolutions(), 61); // 16 + 45 = 61

      // Large jump (not rollover): 50 -> 248 (delta=198)
      // 50 is NOT < 50, so not near low boundary → not a rollover
      // Should count as 198 actual jumps
      decoder.processPacket(createPacket(248));
      assert.equal(decoder.getRevolutions(), 259); // 61 + 198 = 259

      // Rollover 2: 248 -> 3 (delta=245, complement=251-245=6)
      decoder.processPacket(createPacket(3));
      assert.equal(decoder.getRevolutions(), 265); // 259 + 6 = 265 - should NOT reset to 0!
    });

    it('ignores duplicate values', () => {
      decoder.processPacket(createPacket(5));
      const result1 = decoder.processPacket(createPacket(5));
      const result2 = decoder.processPacket(createPacket(5));
      assert.equal(result1.revolutions, 5);
      assert.equal(result2.revolutions, 5); // No change
    });

    it('resets on disconnect', () => {
      decoder.processPacket(createPacket(50));
      assert.equal(decoder.processPacket(createPacket(55)).revolutions, 5);

      decoder.reset();

      const result = decoder.processPacket(createPacket(10));
      assert.equal(result.revolutions, 0); // Fresh baseline
    });
  });

  describe('formatForWebSocket', () => {
    it('outputs only revolutions and timestamp', () => {
      decoder.processPacket(createPacket(10));
      const ws = decoder.formatForWebSocket({ address: 'AA:BB', name: 'R-Q008' });

      assert.equal('revolutions' in ws.data, true);
      assert.equal('rpm' in ws.data, false);
      assert.equal('avgRPM' in ws.data, false);
      assert.equal('maxRPM' in ws.data, false);
      assert.equal('calories' in ws.data, false);
    });
  });
});

/**
 * Create a mock 0xAD packet with jump count at bytes 14-15
 */
function createPacket(jumpCount) {
  const packet = new Uint8Array(20);
  packet[0] = 0xAD; // Packet type
  packet[1] = 0;    // Sequence
  packet[14] = jumpCount & 0xFF;
  packet[15] = (jumpCount >> 8) & 0xFF;
  return packet;
}
