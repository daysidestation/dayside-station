import React, { useContext, useRef, useState } from 'react';
import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { AppChrome, AppThemeProvider } from '@/lib/ui';
import { getToken } from '@/lib/auth.js';
import getLogger from '@/lib/logging/Logger.js';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { readCapture } from './captureInput.js';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'capture' }));

// Any site can link here with text filled in, so nothing is saved until the
// person presses Save. Sizes and names only go to the log, never the text.
export default function CapturePage({ takeEntry, destinations }) {
  const [entry] = useState(() => readCapture(takeEntry(), destinations));
  const [to, setTo] = useState(entry.to);
  const [text, setText] = useState(entry.text);
  const [state, setState] = useState('editing');
  const [problem, setProblem] = useState('');
  // A scoped session is a cookie this page cannot see; the save's 401 asks for it.
  const scoped = useContext(PublicAuthContext)?.data?.sessionMode === 'scoped';
  const [signedIn, setSignedIn] = useState(() => scoped || Boolean(getToken()));
  const attempt = useRef({});
  const destination = destinations[to];
  useDocumentTitle(destination?.title ?? 'Capture');

  async function save() {
    const value = text.trim();
    if (!value || state === 'saving') return;
    // A repeat of the same text is the same entry, so trying again cannot save it twice.
    if (attempt.current.value !== value || attempt.current.to !== to)
      attempt.current = { value, to, id: crypto.randomUUID() };
    setState('saving');
    setProblem('');
    try {
      const refusal = await destination.save(value, attempt.current.id);
      logger().info(refusal ? 'capture.refused' : 'capture.saved', { to, length: value.length });
      setState(refusal ? 'editing' : 'saved');
      setProblem(refusal ?? '');
    } catch (error) {
      logger().warn('capture.failed', { to, status: error.status ?? null });
      setState('editing');
      if (error.status === 401) setSignedIn(false);
      else setProblem('Not confirmed as saved. Try again; it will not be added twice.');
    }
  }

  if (!signedIn) return <LoginScreen onLogin={() => setSignedIn(true)} />;
  return <AppThemeProvider forceColorScheme="dark"><AppChrome title={destination?.title ?? 'Capture'}>
    <Stack p="md" maw={560} mx="auto" w="100%">
      {!destination ? <Group>
        {Object.entries(destinations).map(([id, { title }]) =>
          <Button key={id} variant="light" size="md" onClick={() => setTo(id)}>{title}</Button>)}
      </Group> : state === 'saved' ? <>
        <Text role="status" fw={600}>{destination.saved}</Text>
        <Text style={{ whiteSpace: 'pre-line' }}>{text}</Text>
        <Group><Button variant="light" onClick={() => { setText(''); setState('editing'); }}>Add another</Button></Group>
      </> : <>
        <Textarea aria-label={destination.title} placeholder={destination.placeholder} autosize minRows={4} data-autofocus autoFocus
          value={text} readOnly={state === 'saving'} onChange={event => setText(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            save();
          }} />
        {problem && <Text role="alert">{problem}</Text>}
        <Group justify="space-between">
          <Text size="sm" c="dimmed">Enter to save, Shift+Enter for a new line</Text>
          <Button loading={state === 'saving'} disabled={!text.trim()} onClick={save}>Save</Button>
        </Group>
      </>}
    </Stack>
  </AppChrome></AppThemeProvider>;
}
