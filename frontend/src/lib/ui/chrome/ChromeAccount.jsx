import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Menu } from '@mantine/core';
import ProfileAvatar from '../../identity/ProfileAvatar.jsx';
import { ActionMenu } from '../ActionMenu.jsx';
import { ConfirmModal } from '../ConfirmModal.jsx';

export function ChromeAccount({ account }) {
  const { currentId, members, requestSwitch, settings, retry, dirty } = account;
  const current = members.find(member => member.id === currentId);
  const name = account.currentName ?? current?.name;
  const trigger = useRef(null);
  const [choice, setChoice] = useState(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(null);

  function dismiss() {
    setChoice(null);
    trigger.current?.focus({ preventScroll: true });
  }

  async function select(member) {
    if (pending || member.id === currentId || !members.some(item => item.id === member.id)) return;
    dismiss();
    setPending(true);
    setFailed(null);
    try {
      if (!await requestSwitch(member.id)) setFailed(member.id);
    } catch {
      setFailed(member.id);
    } finally {
      setPending(false);
    }
  }

  function choose(member) {
    if (dirty) {
      trigger.current?.focus({ preventScroll: true });
      setChoice(member.id);
    } else {
      select(member);
    }
  }

  const canSwitch = !retry && members.some(member => member.id !== currentId);
  const target = canSwitch && members.find(member => member.id === choice && member.id !== currentId);
  useLayoutEffect(() => {
    if (!target) setChoice(null);
  }, [target]);
  const retryMember = members.find(member => member.id === failed && member.id !== currentId);
  const avatar = name && <span aria-hidden="true" style={{ display: 'inline-flex' }}>
    <ProfileAvatar id={currentId} name={name} size={64} showInitialsWhileLoading />
  </span>;
  if (!settings && !canSwitch) {
    return <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
      {avatar}{name}
      {retry && <Button variant="subtle" loading={account.retrying} onClick={retry}>Retry household members</Button>}
    </span>;
  }

  return <>
    <ActionMenu position="bottom-end" disabled={pending} trigger={(
      <Button ref={trigger} variant="subtle" className="ds-touch-target"
        aria-label={canSwitch ? "Switch household member" : "Account"} title={name} leftSection={avatar}>
        {name}
      </Button>
    )}>
      {canSwitch && members.map(member => (
        <Menu.Item key={member.id} disabled={member.id === currentId}
          aria-current={member.id === currentId || undefined} onClick={() => choose(member)}>
          {member.name}
        </Menu.Item>
      ))}
      {retry && <Menu.Item disabled={account.retrying} onClick={retry}>Retry household members</Menu.Item>}
      {canSwitch && retryMember && <Menu.Item onClick={() => choose(retryMember)}>Retry switch</Menu.Item>}
      {settings && <Menu.Item onClick={settings}>Settings</Menu.Item>}
    </ActionMenu>
    <ConfirmModal opened={!!target} onClose={dismiss} onConfirm={() => canSwitch && target && select(target)}
      title="Switch household member" message={`Discard unsaved changes and switch to ${target?.name}?`}
      confirmLabel="Switch" />
  </>;
}
