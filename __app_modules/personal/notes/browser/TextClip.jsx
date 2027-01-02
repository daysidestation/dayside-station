import React, { useEffect, useRef, useState } from 'react';
import { Button, Group, Loader, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import getLogger from '@/lib/logging/Logger.js';
import { ArticleText } from './ArticleText.jsx';
import { useClipKey, useCurrentNote } from './useNoteSession.js';
import { ClipNotebook } from './ClipNotebook.jsx';
import { paragraphs, plain } from './clipWords.js';
import { useClipNotebooks } from './clipNotebooks.js';
import { askLayout, askTitle, firstLine } from './deliver.js';
import { layOut } from './layOut.js';
import './ArticleClip.scss';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'text-clip' }));

const ONE_LINE = 80, PATIENCE = 20_000, SAVE_WAITS = 8000;
const wait = time => new Promise(done => { setTimeout(done, time); });

/** One short line says what it is by itself. */
export const worthTidying = text => text.trim().length > ONE_LINE || text.trim().includes('\n');

/** Every line on a line of its own, and no sign in it read as Markdown. */
const asCopied = text => plain(text).split(/\r\n|\r|\n/).map(line => line.trim()).join('  \n').replace(/(  \n){2,}/g, '\n\n');

/**
 * Words copied from a page, laid out here at once (layOut.js): `html` is the part of the page they stand in, where it came along.
 * The station finds a title for them, and the layout of lines that no rule can place. The person sees what is saved, and can
 * take the words as they were copied.
 */
export default function TextClip(props) {
  const key = useClipKey(props.source, props.text, props.html);
  if (!key) return <Text role="alert">Sign-in changed. Share again to save a new note.</Text>;
  return <Clip key={key} {...props} />;
}

function Clip({ text, html, source, deciding, saving, problem, onSave }) {
  const current = useCurrentNote();
  const [name, setName] = useState(() => firstLine(text));
  // Null until it is laid out, which takes a moment; '' when it cannot be.
  const [body, setBody] = useState(null);
  const [asked, setAsked] = useState(false);
  const [picked, setPicked] = useState(null);
  const [comment, setComment] = useState('');
  const [saveWaits, setSaveWaits] = useState(false);
  const typed = useRef(false), laid = useRef(null), asking = useRef(null), found = useRef({});
  const notebooks = useClipNotebooks();
  useEffect(() => {
    let left = false;
    found.current = {};
    laid.current = layOut(text, { html, source }).catch(() => ({ body: '', how: 'none', sure: false }));
    laid.current.then(answer => { if (!left) { found.current.body ??= answer.body; setBody(found.current.body); } });
    return () => { left = true; };
  }, [text, html, source]);
  useEffect(() => {
    // Words for the journal or the food log are not a note's to read.
    if (deciding) return undefined;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), PATIENCE);
    const left = () => stop.signal.aborted && stop.signal.reason === 'left';
    const naming = askTitle(text, stop.signal).catch(() => null).then(title => {
      if (left()) return null;
      found.current.title = title;
      if (title && !typed.current) setName(title);
      setAsked(true);
      return title;
    });
    const placing = laid.current.then(async ({ how, sure }) => {
      const better = sure || left() ? null : await askLayout(text, { signal: stop.signal }).catch(() => null);
      if (better && !left()) { found.current.body = better; setBody(better); }
      return { how, asked: !sure, placed: Boolean(better) };
    });
    asking.current = Promise.all([naming, placing]);
    asking.current.then(([title, layout]) => {
      clearTimeout(timer);
      if (!left()) logger().info('clip.text-tidied', { titled: Boolean(title), ...layout, typed: typed.current, length: text.length });
    });
    return () => { clearTimeout(timer); stop.abort('left'); };
  }, [text, html, source, deciding]);
  const format = body === '' ? 'copied' : picked ?? 'tidy';
  const save = async () => {
    if (saving || saveWaits || deciding) return undefined;
    // A note is not changed after it is saved, so its title and layout may still arrive.
    setSaveWaits(true);
    await Promise.race([asking.current, wait(SAVE_WAITS)]);
    if (!current()) return;
    setSaveWaits(false);
    const answer = found.current;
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
    <TextInput aria-label="Title" value={name} maxLength={200} readOnly={busy} rightSection={!asked && !typed.current ? <Loader size="xs" aria-label="Finding a title" /> : null}
      onChange={event => { typed.current = true; setName(event.currentTarget.value); }} onKeyDown={enter} onFocus={event => event.currentTarget.select()}
      classNames={{ input: 'article-clip__title' }} data-autofocus autoFocus />
    <Group gap="xs" wrap="nowrap" justify="space-between">
      <SegmentedControl aria-label="Save as" value={format} onChange={setPicked} disabled={!body || busy}
        data={[{ value: 'tidy', label: 'Tidy' }, { value: 'copied', label: 'As copied' }]} />
      <ClipNotebook notebooks={notebooks} disabled={busy} />
    </Group>
    <div className="article-clip__page" tabIndex={0} role="region" aria-label="Note" aria-busy={body === null || undefined}>
      {source && <Text size="xs" c="dimmed" mb={6}>{new URL(source).hostname.replace(/^www\./, '')}</Text>}
      {format === 'tidy' && body ? <ArticleText body={body} /> : <p className="article-clip__copied">{text}</p>}
    </div>
    {problem && <Text size="sm" role="alert">{problem}</Text>}
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Comment" placeholder="Add a comment" value={comment} maxLength={2000} readOnly={busy} className="article-clip__comment" onChange={event => setComment(event.currentTarget.value)} onKeyDown={enter} />
      <Button loading={busy} disabled={deciding} onClick={save}>Save</Button>
    </Group>
  </Stack>;
}
