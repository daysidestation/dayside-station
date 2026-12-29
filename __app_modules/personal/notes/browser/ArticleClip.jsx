import React, { useEffect, useState } from 'react';
import { Button, Group, Skeleton, Stack, Text } from '@mantine/core';
import { daysideApiResponse } from '@/lib/api.mjs';
import getLogger from '@/lib/logging/Logger.js';
import './ArticleClip.scss';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'article-clip' }));

/** The page as a browser tab shows it, else as the station can open it. */
async function pageAt(url, readPage) {
  const html = await readPage(url);
  if (html) return { html, from: 'tab' };
  const response = await daysideApiResponse('/api/v1/notes/page', { method: 'POST', data: { url } });
  if (response.status === 401) return { signIn: true, html: '', from: 'station', status: 401 };
  const body = await response.json().catch(() => ({}));
  return response.ok ? { html: body.html ?? '', from: 'station' } : { html: '', from: 'station', status: response.status };
}

/**
 * The article found in a page, as it will be kept, and one button that keeps it. A page without one can still be
 * kept as a link. Nothing is saved until the button is pressed.
 */
export default function ArticleClip({ url, title, readPage, saving, problem, onSave, onSignIn }) {
  const [found, setFound] = useState(null);
  const host = new URL(url).hostname.replace(/^www\./, '');
  useEffect(() => {
    let left = false;
    (async () => {
      const page = await pageAt(url, readPage);
      if (left) return;
      if (page.signIn && onSignIn) return onSignIn();
      const [{ readArticle }, { ArticleText }] = await Promise.all([import('./readArticle.js'), import('./ArticleText.jsx')]);
      const article = page.html ? readArticle(page.html, url) : null;
      logger().info('clip.read', { host, from: page.from, status: page.status ?? null, size: page.html.length, found: Boolean(article), length: article?.body.length ?? 0 });
      if (!left) setFound({ article, ArticleText });
    })().catch(error => {
      logger().warn('clip.read-failed', { host, error: error?.message });
      if (!left) setFound({ article: null });
    });
    return () => { left = true; };
  }, [url]);   // eslint-disable-line react-hooks/exhaustive-deps

  const article = found?.article;
  const name = article?.title || title || host;
  const byline = article && [article.author && `By ${article.author}`, article.published].filter(Boolean).join(', ');
  const save = () => onSave({
    title: Array.from(name).slice(0, 200).join(''),
    body: article ? [byline && `*${byline}*`, article.body].filter(Boolean).join('\n\n') : `<${url}>`,
    sourceUrl: url,
  }, name);
  return <Stack gap="sm" className="article-clip">
    <div className="article-clip__head">
      <Text fw={600} c="dark.0" lineClamp={2} className="article-clip__title">{name}</Text>
      <Text size="sm" c="dimmed" lineClamp={1}>{[host, article && `${article.minutes} min read`, article?.author].filter(Boolean).join(' · ')}</Text>
    </div>
    {!found ? <div className="article-clip__page" role="status" aria-label="Reading the page"><Skeleton height={10} /><Skeleton height={10} /><Skeleton height={10} width="70%" /></div>
      : article ? <div className="article-clip__page" tabIndex={0} role="region" aria-label="Article">
        <found.ArticleText body={article.body} />
      </div> : <Text size="sm" role="status">No article was found on this page. You can keep the link.</Text>}
    {problem && <Text size="sm" role="alert">{problem}</Text>}
    <Group justify="flex-end"><Button loading={saving} disabled={!found} onClick={save} data-autofocus>{found && !article ? 'Save link' : 'Save article'}</Button></Group>
  </Stack>;
}
