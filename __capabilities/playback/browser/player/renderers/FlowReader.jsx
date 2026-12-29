import { useReadingActivity } from '../useReadingActivity.js';

/** Where an ebook's reader will be. A screen that is sent one says so in words. */
export default function FlowReader({ contentId }) {
  useReadingActivity({ workId: contentId });
  return <div className="paged-reader paged-reader--placeholder" role="status"><p>Ebooks can’t be opened here yet.</p></div>;
}
