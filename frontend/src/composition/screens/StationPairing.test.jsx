import { describe, expect, it, vi } from 'vitest';
import { verify } from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createStationKey, exportStationPublicKey, signStation } from './stationKey.js';
import { StationPairing } from './StationPairing.jsx';
import { pairStation, refreshStation } from './stationPairingService.js';

describe('station browser keys', () => {
  it('keeps the private key nonextractable and signs a Node-verifiable P-256 DER proof', async () => {
    const pair = await createStationKey();
    expect(pair.privateKey.extractable).toBe(false);
    const publicKey = await exportStationPublicKey(pair.publicKey);
    expect(Buffer.from(publicKey, 'base64').toString('base64')).toBe(publicKey);
    const signature = await signStation(pair.privateKey, 'challenge');
    expect(verify('sha256', Buffer.from('challenge'), {
      key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der',
    }, Buffer.from(signature, 'base64'))).toBe(true);
  });

  it('submits the one-time claim and signals completion', async () => {
    const pair = vi.fn().mockResolvedValue({ credentialId: 'screen-1' });
    const onReady = vi.fn();
    render(<StationPairing pair={pair} onReady={onReady} />);
    fireEvent.change(screen.getByLabelText('One-time pairing code'), { target: { value: ' claim-code ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair screen' }));
    await waitFor(() => expect(onReady).toHaveBeenCalledWith({ credentialId: 'screen-1' }));
    expect(pair).toHaveBeenCalledWith('claim-code');
  });

  it('cancels without removing the underlying open layout', () => {
    const onCancel = vi.fn();
    render(<><div>Open room layout</div><StationPairing pair={vi.fn()} onCancel={onCancel} /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.getByText('Open room layout')).toBeInTheDocument();
  });

  it('keeps the open layout available after pairing failure', async () => {
    render(<><div>Open room layout</div><StationPairing pair={vi.fn().mockRejectedValue(Error('storage denied'))} /></>);
    fireEvent.change(screen.getByLabelText('One-time pairing code'), { target: { value: 'claim-code' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair screen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('open screen is still available');
    expect(screen.getByText('Open room layout')).toBeInTheDocument();
  });

  it('stores and reads the nonextractable key before consuming the claim, then runs the three exchanges', async () => {
    const calls = [];
    const rows = new Map();
    const storage = {
      householdId: 'home',
      async put(value) { calls.push('store'); rows.set(value.screenId, value); },
      async get(id) { calls.push('read'); return rows.get(id); },
      async delete(id) { calls.push('delete'); rows.delete(id); },
    };
    const api = vi.fn(async (url) => {
      calls.push(url);
      if (url.endsWith('/redeem')) return { credentialId: 'cred-1' };
      if (url.endsWith('/challenge')) return { challenge: 'challenge-1' };
      return {};
    });
    const result = await pairStation({ claim: ' one-time ', screenId: 'office', api, storage });
    expect(result).toEqual({ credentialId: 'cred-1' });
    expect(calls.slice(0, 2)).toEqual(['store', 'read']);
    expect(calls[2]).toContain('/redeem');
    expect(calls[4]).toContain('/challenge');
    expect(calls[5]).toContain('/browser-session');
    expect(rows.get('office')).not.toHaveProperty('claim');
    expect(rows.get('office')).not.toHaveProperty('credential');
    expect(rows.get('office').privateKey.extractable).toBe(false);
  });

  it('does not send a claim when key storage cannot read the key back', async () => {
    const api = vi.fn();
    const storage = { put: vi.fn(), get: vi.fn().mockResolvedValue(null), delete: vi.fn() };
    await expect(pairStation({ claim: 'one-time', screenId: 'office', api, storage })).rejects.toThrow('storage');
    expect(api).not.toHaveBeenCalled();
    expect(storage.delete).toHaveBeenCalledWith('office');
  });

  it('serializes refresh under the screen lock and clears revoked key material', async () => {
    const stored = { credentialId: 'cred-1', privateKey: (await createStationKey()).privateKey };
    const storage = { get: vi.fn().mockResolvedValue(stored), delete: vi.fn() };
    const api = vi.fn().mockRejectedValue(Object.assign(Error('revoked'), { status: 401 }));
    const requestLock = vi.fn((_name, callback) => callback());
    expect(await refreshStation({ screenId: 'office', api, storage, webLocks: { request: requestLock } })).toBe(false);
    expect(requestLock).toHaveBeenCalledWith('dayside-station:office', expect.any(Function));
    expect(storage.delete).toHaveBeenCalledWith('office');
  });
});
