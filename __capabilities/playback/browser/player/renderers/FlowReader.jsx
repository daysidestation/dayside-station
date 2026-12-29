import { useReadingActivity } from '../useReadingActivity.js';
import { SavedDocument } from './paged/SavedDocument.jsx';
import BookReader from './flow/BookReader.jsx';
import './PagedReader.css';

// Only a book file of this station's own is opened.
const bookPath = /^\/api\/v1\/proxy\/[a-z0-9-]+\/[^?#]+$/i;

function NotOpened({ contentId, children }) {
  useReadingActivity({ workId: contentId });
  return <div className="paged-reader paged-reader--placeholder paged-reader--document" role="status"><p>{children}</p></div>;
}

/** An ebook: its text, laid out for the screen it is on. EPUB only; another kind of file says so. */
export default function FlowReader({ contentId, initialData, page, clear, onRegisterMediaAccess }) {
  const url = initialData?.contentUrl;
  const kind = initialData?.metadata?.fileFormat ?? 'epub';
  if (kind !== 'epub') return <NotOpened contentId={contentId}>This book is a {kind.toUpperCase()} file, which can’t be opened here yet.</NotOpened>;
  if (typeof url !== 'string' || !bookPath.test(url)) return <NotOpened contentId={contentId}>Book unavailable</NotOpened>;
  return <SavedDocument key={`${url}|${page ?? ''}`} Reader={BookReader} contentId={contentId} url={url} title={initialData.title}
    cover={initialData.image} page={page} savedPage={initialData.resume_position} clear={clear} onRegisterMediaAccess={onRegisterMediaAccess} />;
}
