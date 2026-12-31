import React, { useEffect, useRef, useState } from 'react';
import { Button, Group, Loader, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import getLogger from '@/lib/logging/Logger.js';
import { ArticleText } from './ArticleText.jsx';
import { ClipNotebook } from './ClipNotebook.jsx';
import { paragraphs, plain } from './clipWords.js';
import { useClipNotebooks } from './clipNotebooks.js';
import { firstLine, tidyWords } from './deliver.js';
import './ArticleClip.scss';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'text-clip' }));

const ONE_LINE = 80, PATIENCE = 20_000, SAVE_WAITS = 8000;
const NOTHING = { title: null, body: null };
const wait = time => new Promise(done => { setTimeout(() => done(NOTHING), time); });

/** One short line says what it is by itself. */
export const worthTidying = text => text.trim().length > ONE_LINE || text.trim().includes('\n');

/** Every line on a line of its own, and no sign in it read as Markdown. */
const asCopied = text => plain(text).split(/\r\n|\r|\n/).map(line => line.trim()).join('  \n').replace(/(  \n){2,}/g, '\n\n');

/**
 * Words copied from a page. The station finds a title for them and lays the same words out as a message list, a list or paragraphs;
 * until then, and where it cannot, they stand as they were copied. The person sees which one is saved and can take the other.
 */
export default function TextClip({ text, source, deciding, saving, problem, onSave }) {
  const [name, setName] = useState(() => firstLine(text));
  const [found, setFound] = useState(null);
  const [picked, setPicked] = useState(null);
  const [comment, setComment] = useState('');
  const [saveWaits, setSaveWaits] = useState(false);
  const typed = useRef(false), asking = useRef(null);
  const notebooks = useClipNotebooks();
  useEffect(() => {
    // Words for the journal or the food log are not a note's to read.
    if (deciding) return undefined;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), PATIENCE);
    asking.current = tidyWords(text, { signal: stop.signal }).catch(() => NOTHING);
    asking.current.then(answer => {
      clearTimeout(timer);
      if (stop.signal.aborted && stop.signal.reason === 'left') return;
      logger().info('clip.text-tidied', { titled: Boolean(answer.title), tidied: Boolean(answer.body), typed: typed.current, length: text.length });
      if (answer.title && !typed.current) setName(answer.title);
      setFound(answer);
    });
    return () => { clearTimeout(timer); stop.abort('left'); };
  }, [text, deciding]);
  const format = found?.body ? picked ?? 'tidy' : 'copied';
  const save = async () => {
    if (saving || saveWaits || deciding) return undefined;
    let answer = found;
    // A note is not changed after it is saved, so its title and layout may still arrive.
    if (!answer) { setSaveWaits(true); answer = await Promise.race([asking.current ?? NOTHING, wait(SAVE_WAITS)]); setSaveWaits(false); }
    const words = (!typed.current && answer.title) || name.trim() || firstLine(text);
    const tidy = Boolean(answer.body) && picked !== 'copied';
    logger().info('clip.text-save', { tidy, changed: Boolean(picked), typed: typed.current, comment: Boolean(comment.trim()) });
    return onSave({
      title: Array.from(words).slice(0, 200).join(''),
      body: paragraphs([comment.trim() && `${plain(comment.trim())}\n\n---`, tidy ? answer.body : asCopied(text)]),
      ...(source && { sourceUrl: source }), ...(notebooks.value && { notebookId: notebooks.value }),
    }, words);
  };
  const busy = saving || saveWaits;
  const enter = event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !busy) { event.preventDefault(); save(); } };
  return <Stack gap="xs" className="article-clip">
    <TextInput aria-label="Title" value={name} maxLength={200} readOnly={busy} rightSection={!found && !typed.current ? <Loader size="xs" aria-label="Finding a title" /> : null}
      onChange={event => { typed.current = true; setName(event.currentTarget.value); }} onKeyDown={enter} onFocus={event => event.currentTarget.select()}
      classNames={{ input: 'article-clip__title' }} data-autofocus autoFocus />
    <Group gap="xs" wrap="nowrap" justify="space-between">
      <SegmentedControl aria-label="Save as" value={found ? format : 'tidy'} onChange={setPicked} disabled={!found?.body || busy}
        data={[{ value: 'tidy', label: found ? 'Tidy' : 'Tidying…' }, { value: 'copied', label: 'As copied' }]} />
      <ClipNotebook notebooks={notebooks} disabled={busy} />
    </Group>
    <div className="article-clip__page" tabIndex={0} role="region" aria-label="Note" aria-busy={!found || undefined}>
      {source && <Text size="xs" c="dimmed" mb={6}>{new URL(source).hostname.replace(/^www\./, '')}</Text>}
      {format === 'tidy' ? <ArticleText body={found.body} /> : <p className="article-clip__copied">{text}</p>}
    </div>
    {problem && <Text size="sm" role="alert">{problem}</Text>}
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Comment" placeholder="Add a comment" value={comment} maxLength={2000} readOnly={busy} className="article-clip__comment" onChange={event => setComment(event.currentTarget.value)} onKeyDown={enter} />
      <Button loading={busy} disabled={deciding} onClick={save}>Save</Button>
    </Group>
  </Stack>;
}
