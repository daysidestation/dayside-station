import React, { useEffect, useState } from 'react';
import { Button, Group, SegmentedControl, Select, Skeleton, Stack, Text, TextInput } from '@mantine/core';
import { IconArticle, IconBookmark, IconNotebook } from '@tabler/icons-react';
import { daysideApiResponse } from '@/lib/api.mjs';
import { signPhoneIn } from '@/lib/phoneSignIn.js';
import getLogger from '@/lib/logging/Logger.js';
import { useClipNotebooks } from './clipNotebooks.js';
import './ArticleClip.scss';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'article-clip' }));

/** The page as a browser tab shows it, else as the station can open it. */
async function pageAt(url, readPage) {
  const html = await readPage(url);
  if (html) return { html, from: 'tab' };
  const ask = () => daysideApiResponse('/api/v1/notes/page', { method: 'POST', data: { url }, reads: true });
  let response = await ask();
  // Reading a page changes nothing, so in the phone app it is asked again once the phone is signed in.
  if (response.status === 401 && await signPhoneIn()) response = await ask();
  if (response.status === 401) return { signIn: true, html: '', from: 'station', status: 401 };
  const body = await response.json().catch(() => ({}));
  return response.ok ? { html: body.html ?? '', from: 'station' } : { html: '', from: 'station', status: response.status };
}

const NOTHING = { article: null, bookmark: { title: '', text: '', image: '' } };
const paragraphs = parts => parts.filter(Boolean).join('\n\n');
/** What a page says of itself is words here, whatever Markdown is in it. */
const plain = text => text.replace(/[\\`*_[\]<>#|]/g, '\\$&');

const Format = ({ Icon, children }) => <span className="article-clip__format"><Icon size={16} stroke={1.75} aria-hidden />{children}</span>;

/**
 * A page, kept as its article or as a bookmark: its picture, what it says of itself and its address. What there is to
 * read decides which one is chosen at first; a list of links is a bookmark. The person can take the other, change the
 * title, add a comment and choose the notebook. Nothing is saved until the button is pressed.
 */
export default function ArticleClip({ url, title, readPage, saving, problem, onSave, onSignIn }) {
  const [found, setFound] = useState(null);
  const [picked, setPicked] = useState(null);
  const [named, setNamed] = useState(null);
  const [comment, setComment] = useState('');
  const notebooks = useClipNotebooks();
  const host = new URL(url).hostname.replace(/^www\./, '');
  useEffect(() => {
    let left = false;
    (async () => {
      const page = await pageAt(url, readPage);
      if (left) return;
      if (page.signIn && onSignIn) return onSignIn();
      const [{ readArticle, readBookmark }, { ArticleText }] = await Promise.all([import('./readArticle.js'), import('./ArticleText.jsx')]);
      const article = page.html ? readArticle(page.html, url) : null;
      const bookmark = page.html ? readBookmark(page.html, url) : NOTHING.bookmark;
      logger().info('clip.read', { host, from: page.from, status: page.status ?? null, size: page.html.length, found: Boolean(article), listing: article?.listing ?? null, length: article?.body.length ?? 0 });
      if (!left) setFound({ article, bookmark, ArticleText });
    })().catch(error => {
      logger().warn('clip.read-failed', { host, error: error?.message });
      if (!left) setFound(NOTHING);
    });
    return () => { left = true; };
  }, [url]);   // eslint-disable-line react-hooks/exhaustive-deps

  const { article, bookmark } = found ?? NOTHING;
  const format = article && (picked ?? (article.listing ? 'bookmark' : 'article')) === 'article' ? 'article' : 'bookmark';
  const name = named ?? ((format === 'article' && article.title) || title || bookmark.title || host);
  const about = bookmark.text || (article && !article.listing ? article.opening : '');
  const byline = article && [article.author && `By ${article.author}`, article.published].filter(Boolean).join(', ');
  const save = () => {
    const words = name.trim() || host;
    logger().info('clip.save', { host, format, changed: Boolean(picked), comment: Boolean(comment.trim()) });
    return onSave({
      title: Array.from(words).slice(0, 200).join(''),
      body: paragraphs([comment.trim() && `${plain(comment.trim())}\n\n---`, ...(format === 'article' ? [byline && `*${byline}*`, article.body]
        : [bookmark.image && `![](<${bookmark.image}>)`, plain(about), `<${url}>`])]),
      sourceUrl: url,
      ...(notebooks.value && { notebookId: notebooks.value }),
    }, words);
  };
  const enter = event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && found && !saving) { event.preventDefault(); save(); } };

  return <Stack gap="xs" className="article-clip">
    <TextInput aria-label="Title" value={name} maxLength={200} readOnly={saving} onChange={event => setNamed(event.currentTarget.value)} onKeyDown={enter} classNames={{ input: 'article-clip__title' }} />
    <Group gap="xs" wrap="nowrap" justify="space-between">
      <SegmentedControl aria-label="Save as" value={found ? format : picked ?? 'article'} onChange={setPicked} disabled={!found || saving} data={[
        { value: 'article', label: <Format Icon={IconArticle}>Article</Format>, disabled: Boolean(found) && !article },
        { value: 'bookmark', label: <Format Icon={IconBookmark}>Bookmark</Format> },
      ]} />
      <Select aria-label="Notebook" className="article-clip__notebook" data={notebooks.options} value={notebooks.value} onChange={id => notebooks.choose(id ?? '')} allowDeselect={false}
        searchable={notebooks.options.length > 8} disabled={saving} nothingFoundMessage="No such notebook" maxDropdownHeight={220} comboboxProps={{ position: 'bottom-end', width: 240 }}
        leftSection={<IconNotebook size={18} stroke={1.75} aria-hidden />} />
    </Group>
    <div className="article-clip__page" tabIndex={0} role={found ? 'region' : 'status'} aria-label={!found ? 'Reading the page' : format === 'article' ? 'Article' : 'Bookmark'}>
      {!found ? <><Skeleton height={10} /><Skeleton height={10} /><Skeleton height={10} width="70%" /></>
        : format === 'article' ? <>
          <Text size="xs" c="dimmed" mb={6}>{[host, `${article.minutes} min read`, article.author].filter(Boolean).join(' · ')}</Text>
          <found.ArticleText body={article.body} />
        </> : <div className="article-clip__card">
          {bookmark.image && <img src={bookmark.image} referrerPolicy="no-referrer" alt="" onError={event => { event.currentTarget.hidden = true; }} />}
          <div>{about && <Text size="sm" mb={4}>{about}</Text>}
            <Text size="xs" c="dimmed" lineClamp={2} className="article-clip__link">{url}</Text>
            {found && !article && <Text size="sm" mt={6}>There is no article on this page.</Text>}</div>
        </div>}
    </div>
    {problem && <Text size="sm" role="alert">{problem}</Text>}
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Comment" placeholder="Add a comment" value={comment} maxLength={2000} readOnly={saving} className="article-clip__comment" onChange={event => setComment(event.currentTarget.value)} onKeyDown={enter} />
      <Button loading={saving} disabled={!found} onClick={save} data-autofocus>Save</Button>
    </Group>
  </Stack>;
}
