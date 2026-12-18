import { describe, expect, it, vi } from 'vitest';
import { verify } from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createStationKey, exportStationPublicKey, signStation } from './stationKey.js';
import { StationPairing } from './StationPairing.jsx';
import { pairStation, refreshStation } from './stationPairingService.js';

const claimFor = id => `dlsc1~home~${id}~1~${'x'.repeat(43)}`;
const webLocks = { request: (_name, run) => run() };
function memoryStore() {
  let active, candidate;
  return {
    householdId: 'home',
    put: vi.fn(value => { active = value; }), get: vi.fn(() => active), delete: vi.fn(() => { active = undefined; }),
    putCandidate: vi.fn(value => { candidate = value; }), getCandidate: vi.fn(() => candidate),
    deleteCandidate: vi.fn(() => { candidate = undefined; }),
    activateCandidate: vi.fn(value => { active = value; candidate = undefined; }),
  };
}

describe('station browser keys', () => {
  it('keeps the private key nonextractable and signs a Node-verifiable P-256 DER proof', async () => {
    const generate = vi.spyOn(crypto.subtle, 'generateKey');
    const pair = await createStationKey();
    expect(generate).toHaveBeenCalledWith({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    generate.mockRestore();
    await expect(crypto.subtle.exportKey('pkcs8', pair.privateKey)).rejects.toThrow();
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
    const storage = memoryStore();
    const api = vi.fn(async url => {
      if (url.endsWith('/redeem')) {
        expect(storage.getCandidate().credentialId).toBe('cred-1');
        expect(storage.getCandidate().privateKey.extractable).toBe(false);
        return { credentialId: 'cred-1', householdId: 'home', id: 'office' };
      }
      if (url.endsWith('/challenge')) return { challenge: 'challenge-1' };
    });
    const result = await pairStation({ claim: ' ' + claimFor('cred-1') + ' ', screenId: 'office', api, storage, webLocks });
    expect(result).toEqual({ credentialId: 'cred-1' });
    expect(api.mock.calls.map(([path]) => path.split('/').at(-1))).toEqual(['redeem','challenge','browser-session']);
    expect(storage.get()).toMatchObject({ credentialId: 'cred-1', privateKey: { extractable: false } });
    expect(storage.get()).not.toHaveProperty('claim');
    expect(storage.getCandidate()).toBeUndefined();
  });

  it('does not send a claim when key storage cannot read the key back', async () => {
    const api = vi.fn(), storage = memoryStore();
    storage.getCandidate.mockReturnValue(null);
    await expect(pairStation({ claim: claimFor('cred-1'), screenId: 'office', api, storage, webLocks })).rejects.toThrow('storage');
    expect(api).not.toHaveBeenCalled();
    expect(storage.deleteCandidate).toHaveBeenCalledOnce();
  });

  it.each(['redeem', 'browser-session'])('preserves the active key if replacement fails at %s', async step => {
    const storage = memoryStore(), active = { ...await createStationKey(), credentialId: 'active' };
    storage.put(active);
    const api = vi.fn(async url => {
      if (url.endsWith('/' + step)) throw Object.assign(Error('refused'), { status: 401 });
      return { credentialId: 'new', householdId: 'home', id: 'office', challenge: 'challenge' };
    });
    await expect(pairStation({ claim: claimFor('new'), screenId: 'office', api, storage, webLocks })).rejects.toThrow('refused');
    expect(storage.get()).toBe(active);
    expect(storage.getCandidate()).toBeUndefined();
  });

  it.each(['lost redeem response', 'failed post-redeem write'])('recovers a consumed claim after a %s', async failure => {
    const storage = memoryStore();
    const previous = { ...await createStationKey(), credentialId: 'active' };
    storage.put(previous);
    const claim = claimFor('replacement');
    let registered, redeems = 0;
    const api = vi.fn(async (url, input) => {
      if (url.endsWith('/redeem')) {
        redeems++;
        expect(storage.getCandidate()).toMatchObject({ credentialId: 'replacement', screenId: 'office' });
        expect(JSON.stringify(storage.getCandidate())).not.toContain(claim.split('~').at(-1));
        expect(input.screenId).toBe('office');
        registered = input.publicKey;
        if (failure === 'lost redeem response') throw TypeError('connection lost after commit');
        // Every subsequent write fails until the next boot.
        storage.putCandidate.mockImplementationOnce(() => { throw Error('write failed'); });
        storage.activateCandidate.mockImplementationOnce(() => { throw Error('write failed'); });
        return { householdId: 'home', credentialId: 'replacement', id: 'office' };
      }
      if (url.endsWith('/challenge')) {
        expect(input.credentialId).toBe('replacement');
        return { challenge: 'recover-candidate' };
      }
      expect(verify('sha256', Buffer.from(input.challenge), {
        key: Buffer.from(registered, 'base64'), type: 'spki', format: 'der',
      }, Buffer.from(input.signature, 'base64'))).toBe(true);
    });
    await expect(pairStation({ claim, screenId: 'office', storage, api, webLocks })).rejects.toThrow();
    expect(storage.get()).toBe(previous);
    expect(storage.getCandidate().credentialId).toBe('replacement');
    expect(await refreshStation({ screenId: 'office', storage, api, webLocks })).toBe(true);
    expect(storage.get().credentialId).toBe('replacement');
    expect(storage.getCandidate()).toBeUndefined();
    expect(redeems).toBe(1);
  });

  it.each(['redeemed candidate', 'active renewal'])('gets a fresh challenge after a suspended tab resumes during %s', async flow => {
    const storage = memoryStore();
    const stored = { ...await createStationKey(), screenId: 'office', credentialId: 'key', renewAfter: 0 };
    if (flow === 'active renewal') storage.put(stored);
    const signed = [], onCredentialRefused = vi.fn();
    let clock = 0, challengeCount = 0, redeems = 0, expiresAt;
    const api = async (url, body) => {
      if (url.endsWith('/redeem')) { redeems++; return { id: 'office', householdId: 'home', credentialId: 'key' }; }
      if (url.endsWith('/challenge')) {
        expiresAt = clock + 60_000;
        return { challenge: 'nonce-' + ++challengeCount, expiresAt };
      }
      if (url.endsWith('/browser-session')) {
        signed.push(body.challenge);
        if (signed.length === 1) clock += 60_001;
        if (clock >= expiresAt) throw Object.assign(Error('expired'), { code: 'STALE_CHALLENGE', status: 401 });
      }
    };
    if (flow === 'active renewal') {
      expect(await refreshStation({ screenId: 'office', storage, webLocks, api, onCredentialRefused })).toBe(true);
      expect(storage.get().privateKey).toBe(stored.privateKey);
    } else await pairStation({ claim: claimFor('key'), screenId: 'office', storage, webLocks, api });
    expect(signed).toEqual(['nonce-1', 'nonce-2']);
    expect(storage.get().credentialId).toBe('key');
    expect(redeems).toBe(flow === 'active renewal' ? 0 : 1);
    expect(storage.delete).not.toHaveBeenCalled();
    expect(storage.deleteCandidate).not.toHaveBeenCalled();
    expect(onCredentialRefused).not.toHaveBeenCalled();
  });

  it('bounds repeated challenge expiry without discarding the registered candidate', async () => {
    const storage = memoryStore();
    const api = vi.fn(async url => {
      if (url.endsWith('/redeem')) return { id: 'office', householdId: 'home', credentialId: 'key' };
      if (url.endsWith('/challenge')) return { challenge: 'expiring' };
      throw Object.assign(Error('expired'), { code: 'STALE_CHALLENGE', status: 401 });
    });
    await expect(pairStation({ claim: claimFor('key'), screenId: 'office', storage, webLocks, api })).rejects.toThrow('expired');
    expect(api.mock.calls.filter(([url]) => url.endsWith('/challenge'))).toHaveLength(2);
    expect(storage.getCandidate().credentialId).toBe('key');
    expect(storage.deleteCandidate).not.toHaveBeenCalled();
  });

  it('fails safely before storage or network when locks are unavailable', async () => {
    const storage = memoryStore(), api = vi.fn();
    await expect(pairStation({ claim: claimFor('new'), screenId: 'office', api, storage, webLocks: null })).rejects.toMatchObject({ code: 'LOCKS_UNAVAILABLE' });
    expect(storage.putCandidate).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it('serializes refresh under the screen lock and clears revoked key material', async () => {
    const stored = { credentialId: 'cred-1', privateKey: (await createStationKey()).privateKey };
    const storage = memoryStore();
    storage.put(stored);
    const api = vi.fn().mockRejectedValue(Object.assign(Error('revoked'), { status: 401 }));
    const requestLock = vi.fn((_name, callback) => callback());
    expect(await refreshStation({ screenId: 'office', api, storage, webLocks: { request: requestLock } })).toBe(false);
    expect(requestLock).toHaveBeenCalledWith('dayside-station:office', expect.any(Function));
    expect(storage.delete).toHaveBeenCalledOnce();
  });
});
