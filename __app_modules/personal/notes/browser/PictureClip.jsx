import React, { useState } from 'react';
import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import getLogger from '@/lib/logging/Logger.js';
import { ClipNotebook } from './ClipNotebook.jsx';
import { paragraphs, plain } from './clipWords.js';
import { useClipNotebooks } from './clipNotebooks.js';
import './ArticleClip.scss';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'picture-clip' }));

/**
 * A picture taken from a page: `{ data, words, seen }`, or null when it could not be. The picture itself is kept in the note,
 * with the page as its source. `words`, what the page says of it, is its first title; else it is the page's.
 */
export default function PictureClip({ picture, title, source, saving, problem, onSave }) {
  const [id] = useState(() => crypto.randomUUID().replaceAll('-', ''));
  const host = source ? new URL(source).hostname.replace(/^www\./, '') : '';
  // One word, such as Image, says nothing.
  const [name, setName] = useState(() => (/\s/.test(picture?.words ?? '') ? picture.words : title || host));
  const [comment, setComment] = useState('');
  const notebooks = useClipNotebooks();
  if (!picture) return <Text role="alert">This picture could not be taken from its page. Scroll until you can see all of it, then try again.</Text>;
  const save = () => {
    const words = name.trim() || host || 'Picture';
    logger().info('clip.picture-save', { host, size: picture.data.length, seen: Boolean(picture.seen), comment: Boolean(comment.trim()) });
    return onSave({
      title: Array.from(words).slice(0, 200).join(''), body: paragraphs([`![${plain(words)}](:/${id})`, plain(comment.trim())]),
      ...(source && { sourceUrl: source }), ...(notebooks.value && { notebookId: notebooks.value }), picture: { id, data: picture.data },
    }, words);
  };
  const enter = event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !saving) { event.preventDefault(); save(); } };
  return <Stack gap="xs" className="article-clip">
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Title" value={name} maxLength={200} readOnly={saving} onChange={event => setName(event.currentTarget.value)} onKeyDown={enter} onFocus={event => event.currentTarget.select()}
        className="article-clip__comment" classNames={{ input: 'article-clip__title' }} data-autofocus autoFocus />
      <ClipNotebook notebooks={notebooks} disabled={saving} />
    </Group>
    <div className="article-clip__picture"><img src={picture.data} alt={picture.words || 'The picture to save'} /></div>
    {picture.seen && <Text size="sm" c="dimmed">The page does not hand this picture over, so it is saved as it was shown.</Text>}
    {problem && <Text size="sm" role="alert">{problem}</Text>}
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Comment" placeholder="Add a comment" value={comment} maxLength={2000} readOnly={saving} className="article-clip__comment" onChange={event => setComment(event.currentTarget.value)} onKeyDown={enter} />
      <Button loading={saving} onClick={save}>Save</Button>
    </Group>
  </Stack>;
}
