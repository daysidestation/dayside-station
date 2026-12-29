// A magazine, comic or scanned book open on this device: the same reader the screens use, over the whole window.
import React from 'react';
import { PagedReader } from '../../../../../__capabilities/playback/browser/reader.mjs';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import { LoadErrorLine } from '../shared/LoadErrorLine.jsx';
import './ReadView.scss';

export function ReadView({ contentId }) {
  const { pop } = useNav();
  // What the player reads before it opens anything: the address of the pages, and where this was left.
  const { data, error, reload } = useApiResource(contentId ? `api/v1/play/${contentId}` : null);
  return (
    <section className="read-view" aria-label="Reader" data-testid="read-view">
      {data ? <PagedReader contentId={contentId} initialData={data} clear={pop} />
        : error ? <LoadErrorLine kind="document" testId="read-error" onRetry={reload} />
          : <Skeleton height="100%" />}
    </section>
  );
}

export default ReadView;
