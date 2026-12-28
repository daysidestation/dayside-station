import '@mantine/core/styles.css';
import '@fontsource/bitter/400.css';
import { useEffect, useMemo, useState } from 'react';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { AppChrome, AppThemeProvider } from '@/lib/ui';
import { parseChrome } from '@/lib/ui/chrome/config.js';
import { Select } from '@/lib/ui/Select.jsx';
import { DismissStackProvider } from '@/lib/ui/dismiss/DismissStackProvider.jsx';
import { EmptyState, LoadingState, ErrorState } from '@/lib/ui/states.jsx';
import { browserPreference } from '@/lib/browserPreference.js';
import { getUser, subscribeToken } from '@/lib/auth.js';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { MediaPlaybackProvider } from '../../../media/media/browser/embedded.mjs';
import { watchlistPath } from './schedule.js';
import Watchlist from './Watchlist.jsx';
import source from './chrome.yml?raw';
import './study.scss';

const chrome = parseChrome(source, 'study', []);

function Watchlists() {
  const preference = useMemo(() => {
    const user = getUser();
    return user?.sub ? browserPreference('study:list:' + JSON.stringify([user.hid, user.sub]), null) : null;
  }, []);
  const [choice, setChoice] = useState(() => preference?.read());
  const { data, error, reload, poll } = useApiResource(watchlistPath, { dedupe: false, clearDataOnError: true });
  useEffect(() => {
    const refresh = () => poll();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [poll]);
  if (error) return <ErrorState label="Watchlists" error={error} onRetry={reload} />;
  if (!data) return <LoadingState label="watchlists" />;
  const list = data.lists.find(item => item.name === choice) ?? data.lists[0];
  if (!list) return <EmptyState title="No study watchlists yet"
    hint="Ask a household administrator to set up a scripture schedule in Admin → Watchlists."
    action={{ label: 'Refresh', onClick: reload }} />;
  const title = list.title || list.name;
  const prefix = title.match(/^(.+) \([^)]+\)$/)?.[1];
  const commonTitle = prefix && data.lists.every(item => item.title?.startsWith(prefix + ' ('));
  return <section className="study-watchlists" aria-label="Study watchlists">
    <header className="study-heading">
      <h2>{commonTitle ? prefix : 'Watchlists'}</h2>
      <Select aria-label="Watchlist" value={list.name} onChange={event => {
        preference?.write(event.target.value);
        setChoice(event.target.value);
      }}>
        {data.lists.map(item => <option key={item.name} value={item.name}>{commonTitle ? item.title.slice(prefix.length + 2, -1) : item.title || item.name}</option>)}
      </Select>
    </header>
    <MediaPlaybackProvider embedded key={list.name}>
      <Watchlist name={list.name} />
    </MediaPlaybackProvider>
  </section>;
}

export default function StudyApp() {
  useDocumentTitle(chrome.name);
  const [session, setSession] = useState(0);
  useEffect(() => subscribeToken(() => setSession(value => value + 1)), []);
  return (
    <AppThemeProvider pack="health" className="study-theme">
      <DismissStackProvider>
        <AppChrome app={chrome.name} {...chrome.layout} status={{ pending: 0, dirty: false }} appearance={chrome.header.appearance}>
          <Watchlists key={session} />
        </AppChrome>
      </DismissStackProvider>
    </AppThemeProvider>
  );
}
