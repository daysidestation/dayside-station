import { describe, expect, it } from 'vitest';
import { DeviceRemoteGatewayError } from './DeviceRemoteGatewayError.mjs';

describe('DeviceRemoteGatewayError', () => {
  it('carries a code and the name callers match on', () => {
    const error = new DeviceRemoteGatewayError('Device not found', 'DEVICE_NOT_FOUND');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('DeviceRemoteGatewayError');
    expect(error.code).toBe('DEVICE_NOT_FOUND');
    expect(error.message).toBe('Device not found');
    expect(error).not.toHaveProperty('reason');
  });

  it('carries the device reason when one is given', () => {
    const error = new DeviceRemoteGatewayError('x', 'DAYSIDE_ANDROID_UNSUPPORTED', { reason: 'device owner required' });
    expect(error.reason).toBe('device owner required');
  });
});
