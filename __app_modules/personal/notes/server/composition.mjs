import { YamlNoteRepository } from './adapters/YamlNoteRepository.mjs';
import { JoplinNoteRepository } from './adapters/joplin/JoplinNoteRepository.mjs';
import { resolveJoplinConfig } from './adapters/joplin/joplinConfig.mjs';
import { publicWebPage } from './adapters/PublicWebPage.mjs';
import { createPictureTitler } from './application/pictureTitler.mjs';
import { createTextTidier } from './application/textTidier.mjs';
import { NotesService } from './application/NotesService.mjs';

/** Finds a person's own file notes, or null when they have none. */
export function createPersonalNotes({ dataService }) {
  return (username) => {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(username)) return null;
    const repository = new YamlNoteRepository({ dataService, username });
    return repository.exists() ? repository : null;
  };
}

/**
 * Chooses whose notes a signed-in person opens. Their own file notes come
 * first. Without them, the household's one connected account is used, for its
 * owner only. This is the one place that knows which services are connected.
 */
export function createNotesAccess({ personal = () => null, shared = null, owner = null, missing = [], openPage = publicWebPage(), titlePicture, tidyText }) {
  const refuse = (status, body) => ({ refusal: { status, body } });
  return (username) => {
    const mine = personal(username);
    if (mine) return { service: new NotesService({ repository: mine, openPage, titlePicture, tidyText }) };
    if (!shared || !owner) {
      const names = missing.length ? missing : ['data_api_url', 'data_api_token', 'owner'];
      return refuse(503, { error: `Notes is not configured: missing ${names.join(', ')} (household auth joplin.yml)`, missing: names });
    }
    if (username !== owner) return refuse(403, { error: 'These notes belong to another user' });
    return { service: new NotesService({ repository: shared, openPage, titlePicture, tidyText }) };
  };
}

/**
 * `aiFor(feature)` answers the AI gateway that counts its use under that name; `decisionGateway` says what the lines of a text are.
 *
 * Notes for the household: `notesFor`, which the HTTP router asks for a
 * person's notes, and the connected account's repository and owner for
 * another owner that reads them (Life's review).
 */
export function createNotes({ dataService, getHouseholdAuth, env, fetch, openPage, aiFor = () => null, decisionGateway = null, logger }) {
  const config = resolveJoplinConfig({ getHouseholdAuth, env });
  logger?.info?.('notes.config.loaded', {
    source: config.source, hasUrl: !!config.url, hasToken: !!config.token, owner: config.owner || null,
  });
  const shared = config.missing.length === 0
    ? new JoplinNoteRepository({ baseUrl: config.url, token: config.token, ...(fetch && { fetch }) })
    : null;
  const notesFor = createNotesAccess({
    personal: createPersonalNotes({ dataService }), shared, owner: config.owner || null, missing: config.missing, openPage,
    titlePicture: createPictureTitler({ aiGateway: aiFor('picture-title'), logger }),
    tidyText: createTextTidier({ aiGateway: aiFor('text-title'), decisionGateway, logger }),
  });
  return { notesFor, repository: shared, owner: config.owner || null };
}
