import { useCallback, useEffect, useState } from 'react';
import sha256 from 'crypto-js/sha256.js';
import { DaysideAPI, DaysideAPIText } from '../../../../../../../frontend/src/lib/api.mjs';
import { StarterCredits } from '../../../../../../../__capabilities/starter-library/browser/public.mjs';
import { approvedSegments } from '../../../../portable/music/sheetMusicLearnFile.mjs';
import PianoEmpty from '../../PianoEmpty.jsx';
import { SkeletonStage } from '../../Skeleton.jsx';
import ScorePlayer from './ScorePlayer.jsx';

const itemPath = id => `api/v1/starter-library/items/${encodeURIComponent(id)}`;
const edition = item => JSON.stringify([item.id, item.packId, item.version, item.readerVersion, item.assets, item.credits]);

// A definite answer against the score, as opposed to no answer at all.
class ScoreRefused extends Error {
  constructor() { super('Score unavailable'); this.name = 'ScoreRefused'; }
}
const refuse = () => { throw new ScoreRefused(); };
const isRefusal = error => error instanceof ScoreRefused || error?.status === 403 || error?.status === 404;

function readPlan(raw) {
  try { return JSON.parse(raw); } catch { return refuse(); }
}

export async function readInstalledScore(id, { signal } = {}) {
  const ensureActive = () => { if (signal?.aborted) throw new Error('Score unavailable'); };
  const item = await DaysideAPI(itemPath(id), {}, 'GET', { signal });
  ensureActive();
  if (item?.id !== id || item.kind !== 'score' || item.reader !== 'sheet-music' || item.readerVersion !== '1') refuse();
  const scores = item.assets.filter(a => a.role === 'score' && a.mime === 'application/vnd.recordare.musicxml+xml');
  const plans = item.assets.filter(a => a.role === 'practice' && a.mime === 'application/json');
  if (scores.length !== 1 || plans.length !== 1 || !scores[0].children.includes(plans[0].id)) refuse();
  const [xml, rawPlan] = await Promise.all([scores[0], plans[0]].map(a => {
    if (!/^[a-f0-9]{64}$/.test(a.sha256)) refuse();
    return DaysideAPIText(`api/v1/starter-library/assets/${encodeURIComponent(a.id)}/${a.sha256}`, { signal });
  }));
  ensureActive();
  const plan = readPlan(rawPlan);
  const hash = sha256(xml).toString();
  if (hash !== scores[0].sha256 || sha256(rawPlan).toString() !== plans[0].sha256 || plan?.scoreId !== id
      || !approvedSegments(plan, hash, id)) refuse();
  const current = await DaysideAPI(itemPath(id), {}, 'GET', { signal });
  ensureActive();
  if (!current || edition(current) !== edition(item)) refuse();
  return { item: current, xml, plan };
}

// Each complete check has a deadline, even when a fetch never settles. The first
// check must pass before anything is shown. After that the open score has been
// verified, so only a refusal closes it: with no answer (deadline, no network, a
// restarting server) it stays on the stand and is checked again.
const RECHECK_MS = 5000;
const DEADLINE_MS = 5000;

export default function InstalledScore({ contentId, onLoad }) {
  const [state, setState] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [retry, setRetry] = useState(0);
  const rejectPlan = useCallback(() => setInvalid(true), []);
  useEffect(() => {
    if (invalid) return undefined;
    let cancelled = false;
    let timer;
    let deadline;
    let controller;
    let openedEdition;
    const check = async () => {
      controller = new AbortController();
      const current = controller;
      try {
        const timeout = new Promise((_, reject) => {
          deadline = setTimeout(() => { current.abort(); reject(new Error('Score unavailable')); }, DEADLINE_MS);
        });
        const value = await Promise.race([readInstalledScore(contentId, { signal: current.signal }), timeout]);
        const currentEdition = edition(value.item);
        if (openedEdition && openedEdition !== currentEdition) refuse();
        if (!cancelled && !current.signal.aborted) { openedEdition = currentEdition; setState(value); timer = setTimeout(check, RECHECK_MS); }
      } catch (error) {
        current.abort();
        if (cancelled) return;
        if (openedEdition && !isRefusal(error)) timer = setTimeout(check, RECHECK_MS);
        else setState(false);
      } finally {
        clearTimeout(deadline);
      }
    };
    setState(null); check();
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(deadline); controller?.abort(); };
  }, [contentId, retry, invalid]);
  const settled = invalid || state !== null;
  const loaded = !invalid && Boolean(state);
  useEffect(() => { if (settled) onLoad?.(loaded); }, [settled, loaded, onLoad]);
  if (!invalid && state === null) return <SkeletonStage />;
  if (invalid || !state) return <PianoEmpty message="Could not load this score." actionLabel="Try again" onAction={() => { setState(null); setInvalid(false); setRetry(n => n + 1); }} />;
  return <><ScorePlayer score={{ id: contentId, musicXml: state.xml, sourceXml: state.xml, learnFile: state.plan, requireApprovedPlan: true }} onUnavailable={rejectPlan} /><StarterCredits records={state.item.credits} label="Score credits" /></>;
}
