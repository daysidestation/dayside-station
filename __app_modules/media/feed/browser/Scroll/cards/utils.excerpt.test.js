import { describe, expect, test } from 'vitest';
import { cardExcerpt } from "./utils.js";

describe('cardExcerpt', () => {
  test('decodes escaped entities and drops bare links', () => {
    expect(cardExcerpt('\u{1F4BE} https://example.test/abc \u27A1\uFE0F Play with Tom &amp; Jerry &#39;live&#39; &#x2014; tonight', 'A video'))
      .toBe("Play with Tom & Jerry 'live' — tonight");
  });

  test('shows nothing when the summary only repeats the headline', () => {
    const title = "Injury update: Teammate calls hit 'dirty'; ACL intact, per report - Example Daily";
    expect(cardExcerpt("Injury update: Teammate calls hit 'dirty'; ACL intact, per report Example Daily", title)).toBe('');
  });

  test('keeps a summary that adds to a short headline', () => {
    expect(cardExcerpt('Journal entries are one day behind.', 'Journal')).toBe('Journal entries are one day behind.');
    expect(cardExcerpt('', 'Journal')).toBe('');
    expect(cardExcerpt(null)).toBe('');
  });
});
