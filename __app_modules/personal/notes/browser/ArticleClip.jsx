import React, { useEffect, useState } from 'react';
import { Button, Group, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { IconArticle, IconBookmark } from '@tabler/icons-react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useLoadingRegion } from '@/lib/ui/useLoadingRegion.js';
import { importWithLocalRecovery } from '@/lib/chunkReload.js';
import { daysideApiResponse } from '@/lib/api.mjs';
import { signPhoneIn } from '@/lib/phoneSignIn.js';
import getLogger from '@/lib/logging/Logger.js';
import { useClipKey, useCurrentNote } from './useNoteSession.js';
import { ArticleText } from './ArticleText.jsx';
import { ClipNotebook } from './ClipNotebook.jsx';
import { paragraphs, plain } from './clipWords.js';
import { useClipNotebooks } from './clipNotebooks.js';
import './ArticleClip.scss';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'article-clip' }));

/** The page as a browser tab shows it, else as the station can open it. */
async function pageAt(url, readPage, signal) {
  const html = await readPage(url);
  signal.throwIfAborted();
  if (html) return { html, from: 'tab' };
  const ask = () => daysideApiResponse('/api/v1/notes/page', { method: 'POST', data: { url }, reads: true, signal });
  let response = await ask();
  // Reading a page changes nothing, so in the phone app it is asked again once the phone is signed in.
  if (response.status === 401 && await signPhoneIn() && !signal.aborted) response = await ask();
  if (response.status === 401) return { signIn: true, html: '', from: 'station', status: 401 };
  if (!response.ok && response.status !== 422) throw new Error('Could not read page');
  const body = await response.json();
  return response.ok ? { html: body.html ?? '', from: 'station' } : { html: '', from: 'station', status: response.status };
}

function ArticlePreviewShape() {
  return <div aria-hidden="true">
    <p><SkeletonText width="40%" /></p>
    {Array.from({ length: 3 }, (_, index) => <p key={index}>
      <SkeletonText /><SkeletonText /><SkeletonText width="70%" />
    </p>)}
  </div>;
}

const NOTHING = { article: null, bookmark: { title: '', text: '', image: '' } };

const Format = ({ Icon, children }) => <span className="article-clip__format"><Icon size={16} stroke={1.75} aria-hidden />{children}</span>;

/**
 * A page, kept as its article or as a bookmark: its picture, what it says of itself and its address. What there is to
 * read decides which one is chosen at first; a list of links is a bookmark. The person can take the other, change the
 * title, add a comment and choose the notebook. Nothing is saved until the button is pressed.
 */
export default function ArticleClip(props) {
  const key = useClipKey(props.url);
  if (!key) return <Text role="alert">Sign-in changed. Share again to save a new note.</Text>;
  return <Clip key={key} {...props} />;
}

function Clip({ url, title, readPage, saving, problem, onSave, onSignIn }) {
  const current = useCurrentNote();
  const [found, setFound] = useState(null);
  const [stage, setStage] = useState('page');
  const [revision, setRevision] = useState(0);
  const [retryParser, setRetryParser] = useState(false);
  const pageTiming = useLoadingRegion('ArticleClip', 'preview', stage === 'page' ? 'loading' : stage === 'pageFailed' ? 'failed' : 'loaded');
  const codeTiming = useLoadingRegion('ArticleClip', 'parser', stage === 'code' ? 'loading' : stage === 'codeFailed' ? 'failed' : found ? 'loaded' : null, 'code');
  const failed = stage.endsWith('Failed');
  const exhausted = stage === 'codeFailed' && retryParser;
  const [picked, setPicked] = useState(null);
  const [named, setNamed] = useState(null);
  const [comment, setComment] = useState('');
  const notebooks = useClipNotebooks();
  const host = new URL(url).hostname.replace(/^www\./, '');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      const page = await pageAt(url, readPage, signal);
      if (signal.aborted || !current()) return;
      if (page.signIn) {
        setStage('pageFailed');
        onSignIn?.();
        return;
      }
      if (!page.html) {
        setFound(NOTHING);
        setStage('ready');
        return;
      }
      setStage('code');
      // A rejected module URL is cached for the rest of this document.
      const { readArticle, readBookmark } = await importWithLocalRecovery(
        () => retryParser ? import('./readArticle.js?retry') : import('./readArticle.js'),
      );
      if (signal.aborted || !current()) return;
      const article = readArticle(page.html, url);
      const bookmark = readBookmark(page.html, url);
      logger().info('clip.read', { from: page.from, found: Boolean(article) });
      setFound({ article, bookmark });
      setStage('ready');
    })().catch(() => {
      if (signal.aborted || !current()) return;
      logger().warn('clip.read-failed', {});
      setStage(previous => previous + 'Failed');
    });
    return () => controller.abort();
  }, [revision]); // the clip remounts on URL or account changes

  const { article, bookmark } = found ?? NOTHING;
  const format = article && (picked ?? (article.listing ? 'bookmark' : 'article')) === 'article' ? 'article' : 'bookmark';
  const name = named ?? ((format === 'article' && article.title) || title || bookmark.title || host);
  const about = bookmark.text || (article && !article.listing ? article.opening : '');
  const byline = article && [article.author && `By ${article.author}`, article.published].filter(Boolean).join(', ');
  const save = () => {
    const words = name.trim() || host;
    logger().info('clip.save', { format, changed: Boolean(picked), comment: Boolean(comment.trim()) });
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
      <ClipNotebook notebooks={notebooks} disabled={saving} />
    </Group>
    <div className="article-clip__page" tabIndex={found ? 0 : undefined} role={found ? 'region' : 'status'} aria-label={!found ? (failed ? 'Page preview unavailable' : 'Reading the page') : format === 'article' ? 'Article' : 'Bookmark'}>
      {!found ? <DataSlot key={stage === 'code' ? 'code' : 'page'} componentId="ArticleClip" regionId="preview"
        timing={stage === 'code' ? codeTiming : pageTiming} outcome={failed ? 'failed' : 'loading'} name="page"
        placeholder={ArticlePreviewShape}
        refused={exhausted ? <>
          <Text size="sm">Couldn’t load the article. Keep your title and comment with a bookmark, or share again later to try the article.</Text>
          <Button onClick={() => { setFound(NOTHING); setStage('ready'); }}>Use bookmark</Button>
        </> : null}
        onRetry={exhausted ? undefined : () => {
          if (stage === 'codeFailed') setRetryParser(true);
          setStage('page');
          setRevision(value => value + 1);
        }} />
        : format === 'article' ? <>
          <Text size="xs" c="dimmed" mb={6}>{[host, `${article.minutes} min read`, article.author].filter(Boolean).join(' · ')}</Text>
          <ArticleText body={article.body} />
        </> : <div className="article-clip__card">
          {bookmark.image && <img src={bookmark.image} referrerPolicy="no-referrer" alt="" onError={event => { event.currentTarget.hidden = true; }} />}
          <div>{about && <Text size="sm" mb={4}>{about}</Text>}
            <Text size="xs" c="dimmed" lineClamp={2} className="article-clip__link">{url}</Text>
            {found && !article && <Text size="sm" mt={6}>{retryParser && found === NOTHING ? 'This bookmark includes the link only.' : 'There is no article on this page.'}</Text>}</div>
        </div>}
    </div>
    {problem && <Text size="sm" role="alert">{problem}</Text>}
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label="Comment" placeholder="Add a comment" value={comment} maxLength={2000} readOnly={saving} className="article-clip__comment" onChange={event => setComment(event.currentTarget.value)} onKeyDown={enter} />
      <Button loading={saving} disabled={!found} onClick={save} data-autofocus>Save</Button>
    </Group>
  </Stack>;
}
