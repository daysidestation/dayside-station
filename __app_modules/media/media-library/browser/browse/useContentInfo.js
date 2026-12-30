import { useEffect } from 'react';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { mediaLog } from '../logging/mediaLog.js';
import { infoUrl } from './browsePath.js';

export function useContentInfo(contentId) {
  // swr: an info read ahead on hover (prefetchBrowse.js) paints at once.
  const { data, loading, error, reload } = useApiResource(infoUrl(contentId), { swr: true });

  useEffect(() => {
    if (error) mediaLog.loadFailed({ surface: 'detail', contentId, error: error.message });
  }, [contentId, error]);

  return { info: data ?? null, loading, error, reload };
}

export default useContentInfo;
