import '@mantine/core/styles.css';
import { IconBook2 } from '@tabler/icons-react';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { AppChrome, AppThemeProvider, ColorSchemeMenu } from '@/lib/ui';
import './study.scss';

export default function StudyApp() {
  useDocumentTitle('Study');
  return (
    <AppThemeProvider pack="health" className="study-theme">
      <AppChrome app="Study" status={{ pending: 0, dirty: false }} navigation="none" headerActions={<ColorSchemeMenu key="appearance" />}>
        <section className="study-placeholder">
          <IconBook2 size={40} stroke={1.5} aria-hidden="true" />
          <h2>Study is coming soon</h2>
          <p>Plan what to read or watch next and reflect on what you learn.</p>
        </section>
      </AppChrome>
    </AppThemeProvider>
  );
}
