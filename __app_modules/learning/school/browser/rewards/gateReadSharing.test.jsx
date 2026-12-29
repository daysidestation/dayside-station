import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SchoolSurfaceProvider } from '../portal/SchoolSurface.jsx';
import AgendaStatusBoard from '../status/AgendaStatusBoard.jsx';
import RewardsChest from './RewardsChest.jsx';
import { schoolApi } from '../schoolApi.js';
vi.mock('../schoolApi.js', () => { const endpoints = { schoolApi: {
  stateGates: vi.fn(), boardDay: vi.fn(), agendaPreview: vi.fn(),
} }; return { ...endpoints, createSchoolApi: () => ({ ...endpoints.schoolApi }) }; });
vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: vi.fn() }));
vi.mock('../../../../../frontend/src/services/WebSocketService.js', async () => {
  const { createSchoolRealtimeSource } = await import('#testlib/school/realtimeSource.mjs');
  return { wsService: createSchoolRealtimeSource() };
});
const NO_KIDS = [];
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks();
});
it('mounting rewards never duplicates the board gate read', async () => {
  schoolApi.stateGates.mockResolvedValue({ ok: true, data: { items: [] } });
  render(<SchoolSurfaceProvider surfaceId="portal"><RewardsChest learnerId="one" name="One" onOpen={vi.fn()} /><AgendaStatusBoard kids={NO_KIDS} /></SchoolSurfaceProvider>);
  await act(async () => {});
  expect(schoolApi.stateGates).toHaveBeenCalledTimes(1);
});
it('keeps gate reads independent across two mounted surfaces', async () => {
  schoolApi.stateGates.mockResolvedValue({ ok: true, data: { items: [] } });
  render(<><SchoolSurfaceProvider surfaceId="left"><AgendaStatusBoard kids={NO_KIDS} /></SchoolSurfaceProvider><SchoolSurfaceProvider surfaceId="right"><AgendaStatusBoard kids={NO_KIDS} /></SchoolSurfaceProvider></>);
  await waitFor(() => expect(schoolApi.stateGates).toHaveBeenCalledTimes(2));
});
