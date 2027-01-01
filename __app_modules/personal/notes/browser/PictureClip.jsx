import React, { useEffect, useRef, useState } from 'react';
import { Button, Group, Loader, Stack, Text, TextInput } from '@mantine/core';
import getLogger from '@/lib/logging/Logger.js';
import { useClipKey, useCurrentNote } from './useNoteSession.js';
import { ClipNotebook } from './ClipNotebook.jsx';
import { paragraphs, plain } from './clipWords.js';
import { useClipNotebooks } from './clipNotebooks.js';
import { readPictureTitle, saysNothing } from './pictureTitle.js';
import './ArticleClip.scss';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'picture-clip' }));

/**
 * A picture taken from a page: `{ data, words, seen }`, or null when it could not be. The picture itself is kept in the note,
 * with the page as its source. `words`, what the page says of it, is its first title; else it is the page's. The station
 * then reads the picture for a headline, which takes that place unless the person has typed one.
 */
export default function PictureClip(props) {
  const key = useClipKey(props.source, props.picture?.data, props.picture?.words, props.title);
  if (!key) return <Text role="alert">Sign-in changed. Share again to save a new note.</Text>;
  return <Clip key={key} {...props} />;
}

function Clip({ picture, title, source, saving, problem, onSave }) {
  const current = useCurrentNote();
  const [id] = useState(() => crypto.randomUUID().replaceAll('-', ''));
  const host = source ? new URL(source).hostname.replace(/^www\./, '') : '';
  const [name, setName] = useState(() => (saysNothing(picture?.words ?? '') ? title || host : picture.words));
  const typed = useRef(false), reading = useRef(null);
  const [waits, setWaits] = useState(null);
  useEffect(() => {
    if (!picture) return undefined;
    const controller = new AbortController();
    setWaits('reading');
    reading.current = readPictureTitle(picture.data, undefined, controller.signal);
    reading.current.then(found => {
      if (controller.signal.aborted) return;
      logger().info('clip.picture-title', { found: Boolean(found), typed: typed.current });
      if (found && !typed.current) setName(found);
      setWaits(null);
    });
    return () => controller.abort();
  }, [picture?.data]);
  const [comment, setComment] = useState('');
  const notebooks = useClipNotebooks();
  if (!picture) return <Text role="alert">This picture could not be taken from its page. Scroll until you can see all of it, then try again.</Text>;
  const save = async () => {
    if (saving || waits === 'saving') return undefined;
    // Its headline is almost there, and a note is not renamed afterwards.
    if (waits && !typed.current) setWaits('saving');
    const found = typed.current ? null : await reading.current;
    if (!current()) return;
    const words = (!typed.current && found) || name.trim() || host || 'Picture';
    logger().info('clip.picture-save', { size: picture.data.length, seen: Boolean(picture.seen), comment: Boolean(comment.trim()) });
    return onSave({
      title: Array.from(words).slice(0, 200).join(''), body: paragraphs([`![${plain(words)}](:/${id})`, plain(comment.trim())]),
      ...(source && { sourceUrl: source }), ...(notebooks.value && { notebookId: notebooks.value }), picture: { id, data: picture.data },
    }, words);
  };
  const enter = event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !saving) { event.preventDefault(); save(); } };
  return <Stack gap="xs" className="article-clip">
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Title" value={name} maxLength={200} readOnly={saving} rightSection={waits && !typed.current ? <Loader size="xs" aria-label="Reading the picture" /> : null}
        onChange={event => { typed.current = true; setName(event.currentTarget.value); }} onKeyDown={enter} onFocus={event => event.currentTarget.select()}
        className="article-clip__comment" classNames={{ input: 'article-clip__title' }} data-autofocus autoFocus />
      <ClipNotebook notebooks={notebooks} disabled={saving} />
    </Group>
    <div className="article-clip__picture"><img src={picture.data} alt={picture.words || 'The picture to save'} /></div>
    {picture.seen && <Text size="sm" c="dimmed">The page does not hand this picture over, so it is saved as it was shown.</Text>}
    {problem && <Text size="sm" role="alert">{problem}</Text>}
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Comment" placeholder="Add a comment" value={comment} maxLength={2000} readOnly={saving} className="article-clip__comment" onChange={event => setComment(event.currentTarget.value)} onKeyDown={enter} />
      <Button loading={saving || waits === 'saving'} onClick={save}>Save</Button>
    </Group>
  </Stack>;
}
