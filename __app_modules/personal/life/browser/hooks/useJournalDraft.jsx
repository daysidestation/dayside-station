import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '@/lib/api.mjs';

// A navigation within Life shouldn't lose a journal draft or its retry id.
// Keep private text out of preferences and browser history.
const JournalDraft = createContext(null);

export function JournalDraftProvider({ children }) {
  const pending = useRef(null);
  const saving = useRef(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  async function save(event) {
    event.preventDefault();
    if (saving.current || !text.trim()) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      // Repeating a request after an uncertain network result must not
      // create a second entry or change its original timestamp.
      pending.current ??= {
        'X-Dayside-Input-Id': crypto.getRandomValues(new Uint32Array(4)).join('-'),
        'X-Dayside-Recorded-At': String(Date.now()),
      };
      const response = await daysideApiResponse('/api/v1/journalist/text', {
        method: 'POST', body: text.trim(), headers: pending.current, contentType: 'text/plain; charset=utf-8',
      });
      if (!response.ok) {
        const { error: reason } = await response.json().catch(() => ({}));
        setError({
          unknown_user: 'Your account has no journal set up yet.',
          daily_limit: 'The journal is full for today. Keep a copy and try tomorrow.',
          too_large: 'This entry is too long. Try saving it in parts.',
          device_not_allowed: 'This station cannot save journal entries from the browser.',
        }[reason] || ([401, 403].includes(response.status) ? 'Sign in with your own account to save.' : 'Could not save. Your writing is still here. Try again.'));
        return;
      }
      pending.current = null;
      setText('');
      setRevision(n => n + 1);
    } catch {
      setError('Could not confirm the save. Try again with the same entry.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function edit(value) {
    pending.current = null;
    setText(value);
    setError('');
  }

  const dirty = Boolean(text);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  return <JournalDraft.Provider value={{ text, edit, save, busy, error, revision, dirty }}>
    {children}
  </JournalDraft.Provider>;
}

export function useJournalDraft() {
  return useContext(JournalDraft);
}
