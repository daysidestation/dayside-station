import { expect, it } from 'vitest';
import { parseChrome } from './config.js';

const valid = `app: study
name: Study
layout:
  navigation: none
header:
  appearance: true`;

it.each([
  valid + '\nunknown: true',
  valid + '\napp: study',
  valid.replace('app: study', 'app: other'),
  valid + '\ntabs: [{id: private, label: Private}]',
  valid.replace('navigation: none', 'width: huge'),
  valid + '\ncapabilities: {quickCapture: yes}',
  valid + '\ntabs: [{id: public, label: Public, path: /private}]',
  valid + '\ntabs: [{id: public, label: One}, {id: public, label: Two}]',
])('rejects invalid options %s', source => {
  expect(() => parseChrome(source, 'study', ['public'])).toThrow();
});

it('uses the standard width', () => {
  expect(parseChrome(valid, 'study', []).layout.width).toBe('standard');
});

it.each([
  ['capabilities: {assistant: /private}', 'capabilities.assistant'],
  ['capabilities: {assistant: "https://example.com"}', 'capabilities.assistant'],
  ['tabs: [{id: public, label: Public, icon: ../icon}]', 'tabs.icon'],
  ['tabs: [{id: /private, label: Private}]', 'tabs.id'],
  ['tabs: [{id: public, label: Public, handler: run}]', 'tabs.handler'],
  ['tabs: [{id: public, label: One}, {id: public, label: Two}]', 'tabs.id'],
  ['app: study', 'app'],
  ['layout: {width: huge}', 'layout.width'],
])('identifies the invalid key in %s', (extra, key) => {
  const source = valid.replace('layout:\n  navigation: none\n', '') + '\n' + extra;
  expect(() => parseChrome(source, 'study', ['public', '/private'])).toThrow(key);
});
