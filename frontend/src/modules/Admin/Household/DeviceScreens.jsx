import { useState } from 'react';
import { Button } from '@mantine/core';
import { createAppLogger } from '@/lib/ui';
import { DaysideAPI } from '../../../lib/api.mjs';
import { commandRefusal, screenLine, screenshotSource } from './devicesModel.js';

const logger = createAppLogger('admin').child('device-screens');

/** One screen of a device: what it is doing, a reload, and a picture of it. */
function ScreenRow({ screen, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [said, setSaid] = useState(null);
  const [picture, setPicture] = useState(null);
  const { name, page } = screen;
  const commands = screen.commands ?? [];

  const run = async (action, interrupt = false) => {
    setBusy(action);
    setSaid(null);
    logger.info('command.sent', { page, action, interrupt });
    try {
      const answer = await DaysideAPI(`/api/v1/fleet/${encodeURIComponent(page)}/commands`, { action, ...(interrupt && { interrupt }) }, 'POST');
      if (action === 'screenshot') {
        const source = screenshotSource(answer?.result);
        setPicture(source);
        if (!source) setSaid({ text: 'It sent no picture.' });
      } else setSaid({ text: 'Reloaded.' });
    } catch (error) {
      logger.warn('command.failed', { page, action, state: error.body?.state, status: error.status });
      setSaid({ ...commandRefusal(error), trouble: true });
    } finally {
      setBusy(null);
    }
    if (action === 'reload') onChanged();
  };

  return (
    <li>
      <div className="devices__screen">
        <p><strong>{name}</strong><small>{screenLine(screen)}</small></p>
        {commands.includes('reload') && (
          <Button variant="subtle" size="compact-md" className="ds-touch-target" aria-label={`Reload ${name}`}
            loading={busy === 'reload'} disabled={busy !== null} onClick={() => run('reload')}>Reload</Button>
        )}
        {commands.includes('screenshot') && (
          <Button variant="subtle" size="compact-md" className="ds-touch-target" aria-label={`Screenshot of ${name}`}
            loading={busy === 'screenshot'} disabled={busy !== null} onClick={() => run('screenshot')}>Screenshot</Button>
        )}
      </div>
      <div role="status">
        {said && <p className={said.trouble ? 'devices__trouble' : undefined}>{said.text}</p>}
      </div>
      {said?.inUse && <Button variant="default" size="compact-md" className="ds-touch-target" onClick={() => run('reload', true)}>Reload anyway</Button>}
      {picture && <img src={picture} alt={`${name} just now`} />}
    </li>
  );
}

/** The screens of a device that has several. Commands go to one screen's page, never to the device. */
export function DeviceScreens({ screens, onChanged }) {
  return (
    <section className="devices__screens" aria-label="Screens">
      <h3>Screens</h3>
      <ul>{screens.map(screen => <ScreenRow key={screen.page} screen={screen} onChanged={onChanged} />)}</ul>
    </section>
  );
}
