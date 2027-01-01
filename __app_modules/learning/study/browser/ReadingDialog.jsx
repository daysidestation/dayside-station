import { ArticleShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useEffect, useRef } from 'react';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { Button } from '@/lib/ui/Button.jsx';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { ErrorState, LoadingState } from '@/lib/ui/states.jsx';
import { editionName } from './schedule.js';

export default function ReadingDialog({ chapter, edition, onClose, onSave, busy, feedback }) {
  const { data, error, reload } = useApiResource('/api/v1/info/' + (edition.storageKey ?? edition.contentId).replace(':', '/'), {
    dedupe: false, label: 'scripture chapter',
  });
  const verses = data?.content?.data;
  const savedVerse = useRef(edition.verse);
  const article = useRef(null);
  useEffect(() => {
    if (savedVerse.current && verses?.length) {
      const target = article.current?.querySelector('[aria-pressed="true"]');
      target?.scrollIntoView?.({ block: 'center' });
    }
  }, [verses]);

  return <FormDialog opened closeOnClickOutside={false} title={edition.version ? chapter.title + ' · ' + editionName(edition.version) : chapter.title}
    size="44rem" onClose={onClose} className="study-reader" closeButtonProps={{ 'aria-label': 'Close chapter', size: 44 }}>
    {error || (data && (!Array.isArray(verses) || !verses.length))
      ? <ErrorState label="Chapter" error={error} onRetry={reload} />
      : !data ? <LoadingState componentId="ReadingDialog" regionId="article" placeholder={ReadingDialogArticleShape} label="chapter" />
        : <>
          {onSave && <div className="study-reader-tools">
            {feedback || <span>Choose a verse number to save your place.</span>}
          </div>}
          <article ref={article} aria-label={chapter.title}>
            {verses.map(({ verse, text, headings }, index) => {
              const saved = Number(edition.verse) === Number(verse);
              return <div key={index}>
                {headings?.heading && <h3>{headings.heading}</h3>}
                <p>
                  {onSave && <Button bare aria-label={'Bookmark verse ' + verse} aria-pressed={saved}
                    disabled={busy || !Number(verse)} onClick={() => onSave('bookmark', Number(verse))}>
                    {verse}
                  </Button>}
                  <span>{String(text ?? '').replace(/^[§¶]+/, '')}</span>
                </p>
              </div>;
            })}
          </article>
          {!onSave || edition.complete
            ? <Button onClick={onClose}>Back to watchlist</Button>
            : <Button density="compact" disabled={busy} onClick={() => onSave('complete')}>Mark complete</Button>}
        </>}
  </FormDialog>;
}

function ReadingDialogArticleShape() {
  return <ArticleShape count={9} className="study-reader" />;
}
