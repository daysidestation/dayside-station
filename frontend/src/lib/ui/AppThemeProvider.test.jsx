import { afterEach, describe, it, expect } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { Portal, useMantineColorScheme } from '@mantine/core';
import { AppThemeProvider } from './AppThemeProvider.jsx';
import { ColorSchemeMenu } from './ColorSchemeMenu.jsx';
import { setColorSchemePreference } from '../theme/colorScheme.js';
import { DS_TOKENS } from '../theme/tokens.mjs';

// Reads/flips the color scheme from inside the tree, so the assertions
// exercise real Mantine color-scheme machinery (MantineProvider's own
// forced-vs-free logic), not just prop plumbing.
function SchemeProbe() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return (
    <div>
      <span data-testid="scheme">{colorScheme}</span>
      <button type="button" onClick={() => setColorScheme('light')}>flip</button>
    </div>
  );
}

describe('AppThemeProvider forceColorScheme', () => {
  it('defaults to unforced dark (existing consumers keep changeable color scheme)', () => {
    render(
      <AppThemeProvider>
        <SchemeProbe />
      </AppThemeProvider>
    );
    expect(screen.getByTestId('scheme').textContent).toBe('dark');
    fireEvent.click(screen.getByText('flip'));
    // No forceColorScheme passed through -> Mantine's setColorScheme is live.
    expect(screen.getByTestId('scheme').textContent).toBe('light');
  });

  it('locks the color scheme to dark when forceColorScheme="dark" is passed (Media requirement)', () => {
    render(
      <AppThemeProvider pack="health" forceColorScheme="dark">
        <SchemeProbe />
      </AppThemeProvider>
    );
    expect(screen.getByTestId('scheme').textContent).toBe('dark');
    fireEvent.click(screen.getByText('flip'));
    // Mantine ignores setColorScheme calls entirely while forced.
    expect(screen.getByTestId('scheme').textContent).toBe('dark');
  });
});

it('isolates Mantine variables and scheme on an explicitly scoped app root', () => {
  const {container} = render(<AppThemeProvider pack="admin" scopeId="admin-theme" forceColorScheme="dark">
    <span>Editor</span>
  </AppThemeProvider>);
  expect(container.querySelector('#admin-theme')?.dataset.mantineColorScheme).toBe('dark');
  expect(container.querySelector('style[data-mantine-styles]')?.textContent).toContain('#admin-theme');
});

it('renders two scoped packs together with independent accents and shared control geometry', () => {
  render(<>
    <AppThemeProvider pack="admin" scopeId="admin-preview"><span>Admin preview</span></AppThemeProvider>
    <AppThemeProvider pack="health" scopeId="health-preview"><span>Health preview</span></AppThemeProvider>
  </>);
  const admin = document.getElementById('admin-preview').style;
  const health = document.getElementById('health-preview').style;
  expect(admin.getPropertyValue('--ds-accent')).toBeTruthy();
  expect(health.getPropertyValue('--ds-accent')).toBeTruthy();
  expect(admin.getPropertyValue('--ds-accent')).not.toBe(health.getPropertyValue('--ds-accent'));
  for (const root of [admin, health]) {
    expect(root.getPropertyValue('--ds-control-touch-target')).toBe('44px');
    expect(root.getPropertyValue('--ds-surface')).toBeTruthy();
  }
});

describe('the dark/light choice', () => {
  afterEach(() => act(() => setColorSchemePreference('dark')));
  const surface = id => document.getElementById(id).style.getPropertyValue('--ds-surface');

  it('is dark until someone picks light, then every app that offers it follows', async () => {
    render(<>
      <AppThemeProvider pack="admin" scopeId="offers"><ColorSchemeMenu /></AppThemeProvider>
      <AppThemeProvider pack="health" scopeId="health"><span>Health</span></AppThemeProvider>
      <AppThemeProvider scopeId="one-look"><span>Default</span></AppThemeProvider>
      <AppThemeProvider pack="admin" scopeId="pinned" forceColorScheme="dark"><span>Pinned</span></AppThemeProvider>
    </>);
    const [dark, original, health] = [surface('offers'), surface('one-look'), surface('health')];
    fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Light' }));
    expect(surface('offers')).toBe(DS_TOKENS.light.colors.surface);
    expect(document.getElementById('offers').dataset.mantineColorScheme).toBe('light');
    expect(document.documentElement.dataset.mantineColorScheme).toBe('light');
    expect(document.getElementById('health').dataset.mantineColorScheme).toBe('light');
    expect(surface('health')).not.toBe(health);
    expect(surface('one-look')).toBe(original);
    expect(surface('pinned')).toBe(dark);
    expect(localStorage.getItem('ds-color-scheme')).toContain('light');
  });
});

it('keeps portalled controls under the Health pack that opened them', () => {
  render(<>
    <AppThemeProvider pack="health" scopeId="one" forceColorScheme="dark"><Portal>First menu</Portal></AppThemeProvider>
    <AppThemeProvider pack="health" scopeId="two" forceColorScheme="light"><Portal>Second menu</Portal></AppThemeProvider>
  </>);
  expect(document.getElementById('one')).toHaveTextContent('First menu');
  expect(document.getElementById('two')).toHaveTextContent('Second menu');
});
