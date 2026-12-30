// The split play button, as on the phone (Android's PlayButton): one pill that says what it does and where before it
// is pressed. Left, the action, and a press does exactly that; ⋮ the other actions, when there are any; right, the
// screen. Choosing in either list changes the button and sends nothing.
import React from 'react';
import { Button, Loader, Menu } from '@mantine/core';
import { IconCheck, IconChevronDown, IconDotsVertical } from '@tabler/icons-react';
import { ActionMenu } from '@/lib/ui';
import './SplitPlay.scss';

function Choice({ Icon, name, meta, current, disabled, testId, onClick }) {
  return <Menu.Item className="split-play__choice" data-testid={testId} disabled={disabled} aria-current={current || undefined} onClick={onClick}
    leftSection={<Icon size={20} stroke={1.6} aria-hidden />} rightSection={current ? <IconCheck size={18} stroke={2.2} aria-hidden /> : <span className="split-play__unchecked" />}>
    <span className="split-play__name">{name}</span>
    {meta && <span className="split-play__meta">{meta}</span>}
  </Menu.Item>;
}

/** The screens as a list under the name of one. Choosing sends nothing. Alone, it says where something is on. */
export function ScreenMenu({ name, Icon, screens, screen, onScreen, disabled = false, closed = disabled, alone = false }) {
  return <ActionMenu withinPortal position={alone ? 'bottom-start' : 'bottom-end'} disabled={closed}
    trigger={<Button className={alone ? 'split-play__alone' : 'split-play__where'} disabled={disabled} aria-label={`Screen: ${name}`}
      leftSection={<Icon size={18} stroke={1.6} aria-hidden />} rightSection={<IconChevronDown size={16} aria-hidden />}>{name}</Button>}>
    {screens.map(({ id, name: called, meta, Icon: Its, disabled: off }) => <Choice key={id} testId={`screen-choice-${id}`} Icon={Its} name={called} meta={meta}
      disabled={off} current={id === screen} onClick={() => onScreen(id)} />)}
  </ActionMenu>;
}

/**
 * `actions`: `[{ value, label, Icon }]`; `screens`: `[{ id, name, meta?, Icon, disabled? }]`.
 * `label` is what the left part says when it is more exact than the action ("Ask Pat"), `says` its whole meaning for a screen reader.
 */
export function SplitPlay({ actions, action, onAction, label, says, screens, screen, onScreen, busy = false, disabled = false, onPress }) {
  const doing = actions.find(({ value }) => value === action) ?? actions[0];
  const at = screens.find(({ id }) => id === screen);
  const words = label ?? doing.label;
  const closed = busy || disabled;
  return <Button.Group className="split-play">
    <Button className="split-play__act" disabled={disabled} aria-busy={busy || undefined} aria-label={says ?? `${words} on ${at.name}`} onClick={busy ? undefined : onPress}
      leftSection={busy ? <Loader size={18} color="currentColor" /> : <doing.Icon size={18} stroke={1.9} aria-hidden />}>
      {/* Every action's words lie in the one place, so the rest of the pill stays where it is when another is chosen. */}
      <span className="split-play__words"><span>{words}</span>
        {!label && actions.filter(one => one !== doing).map(one => <span key={one.value} aria-hidden="true" data-words={one.label} />)}</span>
    </Button>
    {actions.length > 1 && <ActionMenu withinPortal position="bottom-start" disabled={closed}
      trigger={<Button className="split-play__more" disabled={disabled} aria-label="Other ways"><IconDotsVertical size={18} aria-hidden /></Button>}>
      {actions.map(({ value, label: name, Icon }) => <Choice key={value} Icon={Icon} name={name} current={value === action} onClick={() => onAction(value)} />)}
    </ActionMenu>}
    <ScreenMenu name={at.name} Icon={at.Icon} screens={screens} screen={screen} onScreen={onScreen} disabled={disabled} closed={closed} />
  </Button.Group>;
}
