import '@mantine/core/styles.css';
import { IconBook2 } from '@tabler/icons-react';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { AppChrome, AppThemeProvider } from '@/lib/ui';
import { parseChrome } from '@/lib/ui/chrome/config.js';
import source from './chrome.yml?raw';
import './study.scss';

const chrome = parseChrome(source, 'study', []);

export default function StudyApp() {
  useDocumentTitle(chrome.name);
  return (
    <AppThemeProvider pack="health" className="study-theme">
      <AppChrome app={chrome.name} {...chrome.layout} status={{ pending: 0, dirty: false }} appearance={chrome.header.appearance}>
        <section className="study-placeholder">
          <IconBook2 size={40} stroke={1.5} aria-hidden="true" />
          <h2>Study is coming soon</h2>
          <p>Plan what to read or watch next and reflect on what you learn.</p>
        </section>
      </AppChrome>
    </AppThemeProvider>
  );
}
