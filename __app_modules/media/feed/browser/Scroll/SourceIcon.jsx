import { useState } from 'react';

export default function SourceIcon({ url, label, className }) {
  const [failed, setFailed] = useState(null);
  if (!url || failed === url) {
    return <span aria-hidden="true" className={className + ' feed-source-initial'}>
      {Array.from(label?.trim() || '•')[0].toUpperCase()}
    </span>;
  }
  return <img src={url} className={className} alt="" onError={() => setFailed(url)} />;
}
