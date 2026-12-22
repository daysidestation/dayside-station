import { YamlNotesAdapter } from './adapters/YamlNotesAdapter.mjs';

/** Finds a person's own file notes, or null when they have none. */
export function createPersonalNotes({ dataService }) {
  return (username) => {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(username)) return null;
    const adapter = new YamlNotesAdapter({ dataService, username });
    return adapter.exists() ? adapter : null;
  };
}
