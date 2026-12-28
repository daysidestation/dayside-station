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
