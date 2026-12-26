// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { PlayResponseService } from './PlayResponseService.mjs';

/** A page-based document's place is a page number, so the seconds rules (a three-minute peek) do not apply. */
describe('PlayResponseService: the saved page of a paged document', () => {
  const svc = new PlayResponseService({ mediaProgressMemory: null, now: () => Date.parse('2026-12-26T12:00:00Z') });
  const book = { id: 'komga:book', resumable: true, contentType: 'paged', format: 'readable_paged',
    manifestUrl: '/api/v1/content/manifest/komga/book', totalPages: 128 };
  const at = (page) => ({ contentId: 'komga:book', playhead: page, duration: 128 });

  it('comes back at an early page', () => {
    expect(svc.toPlayResponse(book, at(3)).resume_position).toBe(3);
  });
  it('starts over once the last page was reached', () => {
    expect(svc.toPlayResponse(book, at(128)).resume_position).toBeUndefined();
  });
  it('ignores a place past the end of the book, or none', () => {
    expect(svc.toPlayResponse(book, at(400)).resume_position).toBeUndefined();
    expect(svc.toPlayResponse(book, null).resume_position).toBeUndefined();
    expect(svc.toPlayResponse(book, at(0)).resume_position).toBeUndefined();
  });
  it('honours resume: false', () => {
    expect(svc.toPlayResponse(book, at(40), { resume: false }).resume_position).toBeUndefined();
  });
  it('agrees with startPositionFor', () => {
    expect(svc.startPositionFor(book, at(40))).toBe(40);
    expect(svc.startPositionFor(book, at(128))).toBe(0);
  });
});
