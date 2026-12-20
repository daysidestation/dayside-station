import React, { useEffect, useRef, useState } from 'react';

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ';
const delta = { left: -1, up: -1, right: 1, down: 1 };

export default function SessionPicker({ anonymous, ...props }) {
  return anonymous ? null : <NamedPicker {...props} />;
}

// The room supplies a reducer dispatch so multiple presses in one frame
// resolve against successive roster states, never the last rendered snapshot.
function NamedPicker({ roster, onCommand, acquireCapture, avatarUrl, allowGuest = true, allowTransfer = false }) {
  const people = roster.participants.filter(p => p.identity.kind !== 'anonymous');
  const options = people.map(p => p.participant_id);
  if (allowGuest) options.push(null);
  const [pads, setPads] = useState({});
  const cursors = useRef({});
  const current = useRef();
  current.current = { options, roster, onCommand };

  useEffect(() => {
    function update(deviceId, pad) {
      cursors.current = { ...cursors.current, [deviceId]: pad };
      setPads(cursors.current);
    }
    const release = acquireCapture(({ phase, action, controller_id }, deviceId) => {
      if (phase !== 'press') return;
      const { options, roster, onCommand } = current.current;
      const held = roster.bindings[deviceId];
      const pad = cursors.current[deviceId] ?? {
        label: 'P' + (Number(controller_id.split(':')[0]) + 1),
        focus: held ?? options[0],
      };
      const direction = delta[action.split('.')[1]];
      const confirm = ['button.a', 'button.select'].includes(action);
      if (action === 'button.b' || action === 'button.lb') {
        if (held) onCommand({ type: 'release', deviceId });
        update(deviceId, { label: pad.label, focus: held ?? pad.focus });
        return;
      }
      if (held || !options.length) return;
      if (pad.name !== undefined) {
        if (direction) update(deviceId, { ...pad, letter: (pad.letter + direction + letters.length) % letters.length });
        if (confirm && pad.name.length < 32) update(deviceId, { ...pad, name: pad.name + letters[pad.letter] });
        if (action === 'button.x') update(deviceId, { ...pad, name: pad.name.slice(0, -1) });
        if (action === 'button.start' && pad.name.trim()) {
          onCommand({ type: 'guest', deviceId, nickname: pad.name.trim() });
          update(deviceId, { label: pad.label, focus: null });
        }
        return;
      }
      if (allowTransfer && action === 'button.y' && pad.attempted && pad.focus &&
          options.includes(pad.focus) && Object.values(roster.bindings).includes(pad.focus)) {
        onCommand({ type: 'transfer', deviceId, participantId: pad.focus });
        update(deviceId, { ...pad, attempted: false });
        return;
      }
      if (direction) {
        const index = (options.indexOf(pad.focus) + direction + options.length) % options.length;
        update(deviceId, { label: pad.label, focus: options[index] });
      } else if (confirm && pad.focus === null && options.includes(null)) {
        update(deviceId, { ...pad, name: '', letter: 0 });
      } else if (confirm && options.includes(pad.focus)) {
        if (!allowTransfer || !Object.values(roster.bindings).includes(pad.focus)) {
          onCommand({ type: 'claim', deviceId, participantId: pad.focus });
        }
        update(deviceId, { ...pad, attempted: true });
      }
    });
    function disconnect({ gamepad }) {
      const id = 'gamepad:' + gamepad.index + ':' + gamepad.id;
      current.current.onCommand({ type: 'release', deviceId: id });
      const remaining = { ...cursors.current };
      delete remaining[id];
      cursors.current = remaining;
      setPads(remaining);
    }
    window.addEventListener('gamepaddisconnected', disconnect);
    return () => {
      window.removeEventListener('gamepaddisconnected', disconnect);
      release();
    };
  }, [acquireCapture, allowTransfer]);

  return <section aria-label="Choose a player" style={{ fontSize: 'clamp(20px, 2vw, 40px)' }}>
    <p>D-pad moves · Select confirms · Back (B) releases</p>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1em' }}>
      {options.map(id => {
        const display = people.find(p => p.participant_id === id)?.display;
        const portrait = display?.avatar && avatarUrl?.(display.avatar);
        const taken = Object.values(roster.bindings).includes(id);
        return <div key={JSON.stringify(id)} style={{ textAlign: 'center', padding: '.5em', border: '2px solid', borderRadius: '.5em' }}>
          {portrait && <img width="96" height="96" alt={display.name} src={portrait} />}
          <div>{display?.name ?? 'Guest'}</div>
          {Object.entries(pads).map(([device, pad]) => {
            const held = roster.bindings[device];
            if ((held ?? pad.focus) !== id) return null;
            return <strong key={device} style={{ display: 'block' }}>
              {held ? '✓ ' : '◀ '}{pad.label}
              {!held && taken && pad.attempted && (allowTransfer ? ' · Taken · Y transfers here and disconnects other devices' : ' · Taken, choose again')}
              {!held && pad.name !== undefined && <div>Nickname {pad.name} [{letters[pad.letter].trim() || 'Space'}] · X deletes · Start joins</div>}
            </strong>;
          })}
        </div>;
      })}
    </div>
  </section>;
}
