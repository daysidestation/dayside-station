import { expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { createBluetoothClient } from './bluetoothClient.js';
import { checkBridgeMediaVolume } from './bridgeAudioVolume.js';
import { fetchBridgeWifi } from './bridgeWifiProbe.js';
import { useBridgeMidiTap } from './useBridgeMidiTap.js';

it('uses the piano page tools and preserves native pairing refusal', async () => {
  const state = { ok: true, adapter: { enabled: true }, devices: [] };
  let polls = 0;
  window.dayside = {deviceId: 'piano', piano: {
    bluetoothState: () => state,
    bluetoothCommand: () => ({ok:false, code:'permission_denied', error:'Permission required'}),
    checkVolume: () => ({ok:true, guard:{routeOk:true, musicIndex:15, musicMax:15}}),
    wifi: () => ({ok:true,current:{rssi:-44},recent:[],roams:0}),
    midiTap: () => ({ok:true,tap:{chunks:++polls,recent:['12 C0 08']}}),
  }};
  let result;
  try {
    const client = createBluetoothClient();
    expect(await client.state()).toEqual(state);
    await expect(client.command('pair', {address:'AA:BB:CC:DD:EE:FF'})).rejects.toMatchObject({code:'permission_denied'});
    expect(await checkBridgeMediaVolume()).toMatchObject({available:true, silent:false});
    expect(await fetchBridgeWifi()).toMatchObject({current:{rssi:-44}});
    result = renderHook(() => useBridgeMidiTap({enabled:true,intervalMs:10}));
    await waitFor(() => expect(result.result.current.changes[0]?.pc).toBe(8));
  } finally { result?.unmount(); delete window.dayside; }
});
