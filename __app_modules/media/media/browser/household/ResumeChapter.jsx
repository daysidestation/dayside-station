import React from 'react';
import { ChapterContext } from '../../../../../__capabilities/playback/browser/chapters.mjs';
import { useHouseholdEntry } from './useHousehold.js';

// History records starts. Show the saved place a listener will actually resume.
export function ResumeChapter({ row }) {
  const { entry } = useHouseholdEntry(row.contentId);
  if (!entry) return null;
  return <ChapterContext item={entry} seconds={entry.playhead} />;
}
