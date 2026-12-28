import { useRef, useState } from 'react';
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

  const target = members.find(member => member.id === choice);
  const retryMember = members.find(member => member.id === failed && member.id !== currentId);
  if (retry) {
    return <Button variant="subtle" loading={account.retrying} onClick={retry}>Retry household members</Button>;
  }

  const avatar = name && <span aria-hidden="true">
    <ProfileAvatar id={currentId} name={name} size={64} showInitialsWhileLoading />
  </span>;
  if (!settings && !members.some(member => member.id !== currentId)) {
    return name ? <span title={name}>{avatar}</span> : null;
  }

  return <>
    <ActionMenu position="bottom-end" disabled={pending} trigger={(
      <Button ref={trigger} variant="subtle" className="ds-touch-target"
        aria-label="Switch household member" title={name} leftSection={avatar}>
        {name}
      </Button>
    )}>
      {members.map(member => (
        <Menu.Item key={member.id} disabled={member.id === currentId}
          aria-current={member.id === currentId || undefined} onClick={() => choose(member)}>
          {member.name}
        </Menu.Item>
      ))}
      {retryMember && <Menu.Item onClick={() => choose(retryMember)}>Retry switch</Menu.Item>}
      {settings && <Menu.Item onClick={settings}>Settings</Menu.Item>}
    </ActionMenu>
    <ConfirmModal opened={!!target} onClose={dismiss} onConfirm={() => select(target)}
      title="Switch household member" message={`Discard unsaved changes and switch to ${target?.name}?`}
      confirmLabel="Switch" />
  </>;
}
