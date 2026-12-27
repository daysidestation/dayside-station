import React from 'react';
import { createRoot } from 'react-dom/client';
import '@mantine/core/styles.css';
import { AppThemeProvider } from '../../../lib/ui/AppThemeProvider.jsx';
import { ADMIN_PACK } from '../adminTheme.js';
import { inAccess } from './accessTestKit.jsx';
import { answer, previewFixture } from './accessFixtures.js';

// Every read is answered from the invented household; nothing leaves the page.
const json = (status, body) => new Response(JSON.stringify(body ?? {}), { status, headers: { 'content-type': 'application/json' } });
window.fetch = async (url, { method = 'GET', body } = {}) => {
  const { pathname, search } = new URL(url, window.location.origin);
  if (method === 'POST') { const made = pathname.endsWith('/preview') ? previewFixture(JSON.parse(body).candidate) : null; return json(made ? 200 : 404, made); }
  const { status, body: found } = answer(pathname + search);
  return json(status, found);
};
createRoot(document.getElementById('root')).render(<AppThemeProvider pack={ADMIN_PACK} className="admin-theme" scopeId="admin-theme">
  {inAccess(new URLSearchParams(window.location.search).get('at'))}
</AppThemeProvider>);
