// A magazine, comic or book open on this device: the same readers the screens use, over the whole window.
import React from 'react';
import { FlowReader, PagedReader } from '../../../../../__capabilities/playback/browser/reader.mjs';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { encodeContentId } from '../../../../../frontend/src/lib/contentIdPath.js';
import { useNav } from '../shell/NavProvider.jsx';
import { NotFoundView } from '../shell/NotFoundView.jsx';
import { LoadErrorLine } from '../shared/LoadErrorLine.jsx';
import './ReadView.scss';

export function ReadView({ contentId }) {
  const { pop } = useNav();
  // What the player reads before it opens anything: the address of the pages, and where this was left.
  const { data, error, reload } = useApiResource(contentId ? `api/v1/play/${encodeContentId(contentId)}` : null);
  const Reader = data?.format === 'readable_flow' ? FlowReader : PagedReader;
  return (
    <section className="read-view" aria-label="Reader" data-testid="read-view">
      {data ? <Reader contentId={contentId} initialData={data} clear={pop} />
        : error?.status === 404 ? <NotFoundView />
        : error ? <LoadErrorLine kind="document" testId="read-error" onRetry={reload} />
          : <Skeleton height="100%" />}
    </section>
  );
}

export default ReadView;
