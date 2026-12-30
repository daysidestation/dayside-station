import { readStory } from '../../../portable/archive.mjs';
export {
  buildAtlas, memoryFile, mentionsOf, readStory, referenceKey, referenceTypes, storyCollection, volumeYears,
} from '../../../portable/archive.mjs';

export async function importStories(files) {
  const stories = [];
  let remaining = 32 * 1024 * 1024;
  for (const file of files) {
    if (!/\.(?:md|ya?ml)$/i.test(file.name) || file.size > Math.min(remaining, 2 * 1024 * 1024)) continue;
    remaining -= file.size;
    try {
      stories.push(readStory(file.webkitRelativePath || file.name, await file.text()));
    } catch {
      // One unreadable or malformed document must not hide its siblings.
    }
  }
  // Folder pickers commonly return weekly notes and the long-form text
  // before the directory's volume index. Start at the table of contents.
  stories.sort((a, b) => Number(b.sections.length > 0) - Number(a.sections.length > 0));
  return { stories, skipped: files.length - stories.length };
}
