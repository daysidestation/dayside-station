import { expect, it } from 'vitest';
import { wayOf } from './CallHost.jsx';

const offer = more => ({ app: 'fitness', places: { main: false, compact: true }, canShell: true, ...more });
const stage = more => ({ item: null, size: 'beside', way: 'app', ...more });

it('takes the call into the app only while the app has room for what is open', () => {
  expect(wayOf(null, stage(), false)).toBe('shell');
  expect(wayOf(offer(), stage(), false)).toBe('app');
  expect(wayOf(offer(), stage({ way: 'shell' }), false)).toBe('shell');
  // A timer fits a small place. A book does not, unless it is put away.
  expect(wayOf(offer(), stage({ item: {} }), true)).toBe('app');
  expect(wayOf(offer(), stage({ item: {} }), false)).toBe('shell');
  expect(wayOf(offer(), stage({ item: {}, size: 'away' }), false)).toBe('app');
  expect(wayOf(offer({ places: { main: true, compact: true } }), stage({ item: {} }), false)).toBe('app');
  // Without room for the caller there is no room for the call.
  expect(wayOf(offer({ places: { main: true, compact: false } }), stage(), false)).toBe('shell');
});

it('never covers an app that forbids it', () => {
  expect(wayOf(offer({ canShell: false }), stage({ way: 'shell', item: {} }), false)).toBe('app');
});
