import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { YamlIssueContentsReader } from './YamlIssueContentsReader.mjs';

it('reads the contents file of an issue, and nothing outside its folder', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'issue-contents-'));
  const rootDir = mkdtempSync(path.join(parent, 'toc-'));
  writeFileSync(path.join(rootDir, 'BOOK1.yml'), 'articles:\n  - title: Tail Power\n    page: 18\n');
  writeFileSync(path.join(parent, 'other.yml'), 'secret: true\n');
  const reader = new YamlIssueContentsReader({ rootDir });
  expect(reader.read('BOOK1')).toEqual({ articles: [{ title: 'Tail Power', page: 18 }] });
  expect(reader.read('BOOK2')).toBeNull();
  expect(reader.read('../other')).toBeNull();
});
