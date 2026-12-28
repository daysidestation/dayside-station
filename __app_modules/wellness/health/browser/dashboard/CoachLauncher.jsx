import { ActionIcon } from '@mantine/core';
import { useRef } from 'react';
import { ChromeTools, UiIcon } from '@/lib/ui';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import { ChatOverlay } from '../ChatOverlay/index.jsx';

export function CoachLauncher({ open, onOpen, onClose, blocked, children }) {
  const trigger = useRef(null);
  const launch = () => {
    if (blocked || open || document.querySelector('[aria-modal="true"]')) return false;
    onOpen();
  };
  useHotkey('mod+k', launch);
  const assistant = <>
    <ActionIcon className="health-coach-launcher" size={52} radius="xl" ref={trigger}
      aria-label="Open Health Coach" aria-haspopup="dialog" hidden={blocked || open}
      onClick={launch}>
      <UiIcon name="coach" size={26} />
    </ActionIcon>
    <ChatOverlay open={open} onClose={onClose} getFallbackFocusTarget={() => trigger.current}>
      {children}
    </ChatOverlay>
  </>;
  return <ChromeTools tools={{ assistant }} />;
}
