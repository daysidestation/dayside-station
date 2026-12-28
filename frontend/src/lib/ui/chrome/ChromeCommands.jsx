import { Button, Stack, TextInput } from '@mantine/core';
import { useState } from 'react';
import { useHotkey } from '../../hooks/useHotkey.js';
import { useViewOverlaysActive } from '../AppFrame.jsx';
import { Sheet } from '../Sheet.jsx';

function activate(commands, id, close) {
  const entry = commands.find(command => command.id === id && command.enabled);
  if (!entry) return;
  close?.();
  entry.run();
}

export function ChromeCommands({ commands }) {
  const [mode, setMode] = useState(null);
  const [query, setQuery] = useState('');
  const active = useViewOverlaysActive();
  const enabled = commands.filter(command => command.enabled);
  function open(next, event) {
    const overlays = document.querySelectorAll('[aria-modal="true"],dialog[open],[role="menu"]');
    if (!active || mode || [...overlays].some(node => !node.closest('[hidden],[aria-hidden="true"]'))) return false;
    if ([event.target, document.activeElement].some(node => node?.closest?.('[contenteditable]:not([contenteditable="false"])'))) return false;
    setQuery('');
    setMode(next);
  }
  useHotkey('mod+k', event => open('commands', event));
  useHotkey('?', event => open('help', event));
  const close = () => setMode(null);
  return <Sheet open={Boolean(mode)} onClose={close} title={mode === 'help' ? 'Keyboard reference' : 'Commands'}>
    {mode === 'help' ? <dl>
      <dt>Commands</dt><dd>Ctrl / ⌘ + K</dd>
      <dt>Keyboard reference</dt><dd>?</dd>
      {enabled.filter(command => command.shortcut).map(command => <div key={command.id}>
        <dt>{command.label}</dt><dd>{command.shortcut}</dd>
      </div>)}
    </dl> : <Stack>
      <TextInput label="Search commands" data-autofocus value={query} onChange={event => setQuery(event.currentTarget.value)} />
      {enabled.filter(command => command.label.toLowerCase().includes(query.trim().toLowerCase())).map(command =>
        <Button variant="subtle" key={command.id} onClick={() => activate(commands, command.id, close)}>{command.label}</Button>)}
    </Stack>}
  </Sheet>;
}
