import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { MenuNavigationProvider } from "../navigation/MenuNavigationContext.jsx";
import { useMenuNavigationContext } from "../navigation/useMenuNavigationContext.js";
import { ScreenOverlayProvider } from '../overlays/ScreenOverlayProvider.jsx';

vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: { send: vi.fn() } }));
const { wsService } = await import('../../../../frontend/src/services/WebSocketService.js');
const { ScreenPresencePublisher } = await import('./ScreenPresencePublisher.jsx');

let navApi = null;
function NavCapture() { navApi = useMenuNavigationContext(); return null; }

const setup = (deviceId) =>
  render(
    <MenuNavigationProvider>
      <ScreenOverlayProvider>
        <NavCapture />
        <ScreenPresencePublisher deviceId={deviceId} />
      </ScreenOverlayProvider>
    </MenuNavigationProvider>
  );

beforeEach(() => { wsService.send.mockClear(); navApi = null; });
const lastMsg = () => wsService.send.mock.calls.at(-1)?.[0];

describe('ScreenPresencePublisher', () => {
  it('reports active=false on the bare dashboard', () => {
    setup('office-tv');
    expect(lastMsg()).toMatchObject({ deviceId: 'office-tv', active: false });
  });

  it('reports active=true when a player is pushed onto the nav stack', () => {
    setup('office-tv');
    act(() => { navApi.push({ type: 'player', props: {} }); });
    expect(lastMsg()).toMatchObject({ active: true });
  });

  it('renders nothing and never sends without a deviceId', () => {
    setup(null);
    expect(wsService.send).not.toHaveBeenCalled();
  });
});

it('names the app that is open and the game session its host joins', async () => {
  const { registerActivity } = await import('../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js');
  setup('tv');
  act(() => { navApi.push({ type: 'app', props: {} }); });
  let app, game;
  act(() => { app = registerActivity({ schema: 'app.running', foreground: true, label: 'party-games', payload: { appId: 'party-games' } }); });
  expect(lastMsg().scene).toEqual({ kind: 'other', ready: true, app: { id: 'party-games' } });
  act(() => { game = registerActivity({ id: 'g1', schema: 'game.session', label: 'Jeopardy', focused: true, payload: { gameId: 'jeopardy', title: 'Jeopardy', phase: 'board' },
    contexts: [{ schema: 'sharedSession', version: 1, payload: { activityId: 'g1', sessionId: 's1', role: 'host' } }] }); });
  expect(lastMsg().scene.app).toEqual({ id: 'party-games', sessionId: 's1', title: 'Jeopardy' });
  act(() => { game.dispose(); app.dispose(); });
  expect(lastMsg().scene).toEqual({ kind: 'other', ready: true });
});

it('publishes a paused art scene even outside navigation', async () => {
  const {ScreenSceneProvider} = await import('../providers/ScreenSceneContext.jsx');
  const {useScreenScene} = await import('../providers/useScreenScene.js');
  function Scene() { const {setArtScene} = useScreenScene(); return <button onClick={() => setArtScene({kind:'active',ref:'art:quiet',paused:true,ready:true})}>scene</button>; }
  const result = render(<MenuNavigationProvider><ScreenOverlayProvider><ScreenSceneProvider>
    <Scene /><ScreenPresencePublisher deviceId="tv" />
  </ScreenSceneProvider></ScreenOverlayProvider></MenuNavigationProvider>);
  act(() => result.getByText('scene').click());
  expect(lastMsg()).toMatchObject({active:true,playing:false,scene:{kind:'active',ref:'art:quiet',paused:true,ready:true}});
});
