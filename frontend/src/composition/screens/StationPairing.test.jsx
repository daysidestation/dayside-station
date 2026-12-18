import { describe, expect, it, vi } from 'vitest';
import { verify } from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createStationKey, exportStationPublicKey, signStation } from './stationKey.js';
import { StationPairing } from './StationPairing.jsx';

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
});
