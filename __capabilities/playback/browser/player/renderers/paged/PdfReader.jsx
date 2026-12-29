import { useEffect, useState } from 'react';
import getLogger from '../../../../../../frontend/src/lib/logging/Logger.js';
import DocumentReader from './DocumentReader.jsx';
import { pdfSource } from './pdfSource.js';

const reasonFor = (error) => {
  if (error?.name === 'PasswordException') return 'This PDF is locked with a password.';
  if (error?.status === 404) return 'This book’s file is missing from the library.';
  return 'This book could not be opened.';
};

/** A PDF, read as any other document of pages. The PDF package is fetched the first time one is opened. */
export default function PdfReader({ url, title, cover, ...props }) {
  const [source, setSource] = useState({ manifest: null, failed: false });
  useEffect(() => {
    let current = true;
    const request = new AbortController();
    let file = null;
    setSource({ manifest: null, failed: false });
    (async () => {
      try {
        const { openPdf } = await import('./pdfFiles.js');
        if (!current) return;
        file = await openPdf(url, request.signal, (pdf) => pdfSource(pdf, { title, cover }));
        if (current) setSource({ manifest: file.source.manifest, failed: false });
        else { file.source.release(); file.close(); }
      } catch (error) {
        if (!current) return;
        getLogger().warn('reader.pdf.failed', { url, error: error?.message, name: error?.name });
        setSource({ manifest: null, failed: reasonFor(error) });
      }
    })();
    return () => { current = false; request.abort(); file?.source.release(); file?.close(); };
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  return <DocumentReader {...props} source={source} />;
}
