/**
 * A stand-in for the Joplin Data API, enough for the note repository contract:
 * folders, notes, search, paging and the token check. It answers in Joplin's
 * own field names, as the real service does.
 */
export function fakeJoplinApi({ token = 'test-token', clock = Date.now } = {}) {
  const folders = [];
  const notes = [];
  const trash = [];
  const resources = new Map();
  let last = 0;
  const nextId = () => { last += 1; return last.toString(16).padStart(32, '0'); };
  const pick = (row, fields) => Object.fromEntries(fields.split(',').map((field) => [field, row[field] ?? '']));
  const page = (rows, url) => {
    const fields = url.searchParams.get('fields') ?? 'id,title';
    const limit = Number(url.searchParams.get('limit') ?? 100);
    const start = (Number(url.searchParams.get('page') ?? 1) - 1) * limit;
    return Response.json({ items: rows.slice(start, start + limit).map((row) => pick(row, fields)), has_more: start + limit < rows.length });
  };

  return async function fetch(url, { method = 'GET', body } = {}) {
    if (url.searchParams.get('token') !== token) return new Response(null, { status: 403 });
    const [resource, id, part] = url.pathname.replace(/^\/+/, '').split('/');
    if (resource === 'resources' && method === 'POST') {
      const props = JSON.parse(body.get('props'));
      const row = { ...props, id: props.id ?? nextId(), file: await body.get('data').arrayBuffer() };
      resources.set(row.id, row);
      return Response.json({ id: row.id, title: row.title, mime: row.mime });
    }
    if (resource === 'resources') {
      const row = resources.get(id);
      if (!row) return new Response(null, { status: 404 });
      return part === 'file' ? new Response(row.file) : Response.json(pick(row, url.searchParams.get('fields') ?? 'id,title'));
    }
    const sent = body ? JSON.parse(body) : {};
    if (resource === 'folders' && method === 'GET') return page(folders, url);
    if (resource === 'folders' && method === 'POST') {
      const folder = { id: nextId(), parent_id: '', title: sent.title };
      folders.push(folder);
      return Response.json(folder);
    }
    if (resource === 'search') {
      const words = url.searchParams.get('query').toLowerCase().split(/\s+/).filter(Boolean);
      return page(notes.filter((note) => words.every((word) => `${note.title}\n${note.body}`.toLowerCase().includes(word))), url);
    }
    if (resource !== 'notes') return new Response(null, { status: 404 });
    if (!id && method === 'GET') return page([...notes].sort((a, b) => b.updated_time - a.updated_time), url);
    if (!id && method === 'POST') {
      const now = clock();
      if (sent.id && [...notes, ...trash].some((row) => row.id === sent.id)) return new Response(null, { status: 500 });
      const note = { id: sent.id ?? nextId(), parent_id: sent.parent_id ?? '', title: sent.title, body: sent.body, created_time: now, updated_time: now, source_url: sent.source_url ?? '' };
      notes.push(note);
      return Response.json(note);
    }
    // As the real service does: a note in the trash still answers a plain read.
    const note = notes.find((row) => row.id === id) ?? (method === 'GET' ? trash.find((row) => row.id === id) : undefined);
    if (!note) return new Response(null, { status: 404 });
    if (method === 'GET') return Response.json(pick(note, url.searchParams.get('fields') ?? 'id,title'));
    if (method === 'PUT') {
      Object.assign(note, sent, { updated_time: clock() });
      return Response.json(note);
    }
    if (method === 'DELETE') {
      trash.push(...notes.splice(notes.indexOf(note), 1).map((row) => ({ ...row, deleted_time: clock() })));
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 405 });
  };
}
