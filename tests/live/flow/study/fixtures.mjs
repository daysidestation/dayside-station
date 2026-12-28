import { readFileSync } from 'node:fs';
import { silentWave } from '../../../_fixtures/media/silentWave.mjs';
import { makeTile } from '../../../../shared/contracts/studyDashboard.mjs';

const video = readFileSync(new URL('../../../_fixtures/media/video/content-filter-preview.webm', import.meta.url));
const clip = silentWave(312);
const claims = { sub: 'sample', hid: 'fixture', aid: 'local', sid: 'sample', exp: 2000000000 };
const sources = ['Family', 'Audio course', 'Personal', 'Video course', 'Mixed', 'Pool'].map((title, index) => ({
  name: ['family', 'audio', 'personal', 'video', 'mixed', 'pool'][index], title,
  kind: [0, 2].includes(index) ? 'scripture' : 'media', paced: [0, 2].includes(index),
}));
function schedule(source) {
  const version = source.name === 'family' ? 'nirv' : 'nrsv';
  const items = ['Matthew 1', 'Luke 1', 'Matthew 3', 'Mark 1', 'Luke 3', 'Matthew 4'].map((title, i) => {
    const start = i < 2 ? 4 : i < 5 ? 11 : 18;
    const date = day => '2027-01-' + String(day).padStart(2, '0');
    const complete = i === 0 || i === 2;
    return { uid: 'item-' + i, title, waitUntil: date(start), skipAfter: date(start + 6), complete, version,
      editions: [{ version, contentId: 'readalong:scripture/' + version + '/' + i, complete, playable: true,
        readable: true, duration: 312, playhead: i === 3 ? 78 : 0, percent: complete ? 100 : 0, verse: i === 3 ? 2 : null }] };
  });
  return { ...source, namespace: source.name, today: '2027-01-13', items, queue: ['item-3', 'item-4'] };
}

export async function installStudyFixtures(context, { target = 'local', empty, unavailable, conflict } = {}) {
  const lists = new Map(sources.filter(s => s.paced).map(source => [source.name, schedule(source)]));
  const tiles = { w1: { ...makeTile('family'), target }, w2: { ...makeTile('audio'), format: 'detailed' },
    w3: { ...makeTile('personal'), format: 'progress' } };
  const ids = Object.keys(tiles);
  const layout = { version: 1, home: 'overview', tabs: [{ id: 'overview', label: 'Overview', tiles,
    rows: [{ tiles: ids }], phone: ids.map(id => ({ tiles: [id] })) }] };
  let server = { owner: claims.sub, household: claims.hid, revision: 'one', status: empty ? 'default' : 'custom', layout: empty ? null : layout };
  await context.routeWebSocket('**/*', () => {});
  await context.addInitScript(user => location.hostname === '127.0.0.1' && localStorage.setItem('ds_token', 'fixture.' + btoa(JSON.stringify(user)) + '.fixture'), claims);
  await context.route('**/*', async route => {
    const req = route.request();
    const { pathname: path, hostname } = new URL(req.url());
    if (!['127.0.0.1', 'localhost'].includes(hostname)) return route.abort();
    if (!path.startsWith('/api/')) return route.continue();
    const send = json => route.fulfill({ json });
    if (path.endsWith('/supervision/bootstrap')) return send({ enabled: false });
    if (path.endsWith('/auth/context')) return send({ needsSetup: false, user: claims, browserAccess: { signedIn: true, apps: ['study'] } });
    if (path.endsWith('/device/config')) return send({ devices: { fixture: { name: 'Living room', fleet: true, content_control: { type: 'websocket' } } } });
    if (path.endsWith('/dashboard-layout')) {
      if (unavailable) return route.fulfill({ status: 503, json: { code: 'dashboard_unavailable' } });
      if (req.method() === 'PUT') {
        const body = req.postDataJSON();
        if (conflict || body.revision !== server.revision) return route.fulfill({ status: 409, json: { code: 'dashboard_conflict' } });
        server = { ...server, revision: server.revision + 'x', layout: body.layout ?? null, status: body.useDefault ? 'default' : 'custom' };
      }
      return send(server);
    }
    if (path.endsWith('/catalog')) return send({ sources: empty ? [] : sources });
    if (path.includes('/study/catalog/')) {
      const source = sources.find(s => s.name === path.split('/').at(-1));
      const items = ['A sense of scale', 'The visible universe', 'Mapping the stars'].map((title, i) => ({
        uid: 'lesson-' + i, title, actions: [source.name === 'video' || (source.name === 'mixed' && i) ? 'watch' : 'listen'],
        listId: source.name, contentId: 'plex:' + (source.name === 'video' ? i + 10 : i), duration: source.name === 'video' ? 15 : 312, seconds: i || source.name === 'video' ? 0 : 78, percent: i === 1 ? 100 : 25,
        available: true, complete: i === 1, lastPlayed: i ? null : '2027-01-12T08:00:00Z',
      }));
      return send({ source, items, next: items[0], total: source.name === 'pool' ? null : items.length, cursor: null, completed: 1 });
    }
    if (path.includes('/study/watchlists/')) {
      const list = lists.get(path.split('/')[6]);
      if (req.method() === 'POST') {
        const { uid, action, verse } = req.postDataJSON();
        const item = list.items.find(row => row.uid === uid);
        if (action === 'bookmark') item.editions[0].verse = verse;
        else item.complete = item.editions[0].complete = action === 'complete';
        return send(action === 'complete' ? { undoToken: 'fixture' } : { saved: true });
      }
      return send(list);
    }
    const data = [{ verse: 1, text: 'The beginning of the gospel of Jesus Christ.' }, { verse: 2, text: 'As it is written in the prophets.' }];
    if (path.includes('/info/')) return send({ content: { data } });
    if (path.includes('/queue/')) return send({ items: [{ contentId: decodeURIComponent(path.slice(path.indexOf('/queue/') + 7)) }] });
    if (path.includes('/play/')) {
      if (path.includes('plex') && path.includes('10')) return send({ id: 'plex:10', contentId: 'plex:10', title: 'A sense of scale',
        category: 'video', type: 'video', format: 'video', mediaType: 'video', duration: 15, mediaUrl: '/api/v1/lesson.webm' });
      const audio = path.includes('plex');
      const id = audio ? 'plex:0' : 'readalong:scripture/nirv/3';
      return send({ id, contentId: id, title: audio ? 'A sense of scale' : 'Mark 1', category: audio ? 'audio' : 'readalong',
        type: audio ? 'audio' : 'scripture', format: audio ? 'audio' : 'readalong', mediaType: 'audio',
        duration: 312, mediaUrl: '/api/v1/silent.wav', content: { type: 'verses', data } });
    }
    if (path.endsWith('/lesson.webm')) return route.fulfill({ contentType: 'video/webm', body: video });
    if (path.endsWith('/silent.wav')) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers().range || '');
      if (!match) return route.fulfill({ contentType: 'audio/wav', body: clip });
      const first = Number(match[1]), last = match[2] ? Math.min(Number(match[2]), clip.length - 1) : clip.length - 1;
      return route.fulfill({ status: 206, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes',
        'content-range': 'bytes ' + first + '-' + last + '/' + clip.length }, body: clip.subarray(first, last + 1) });
    }
    return send({});
  });
}
