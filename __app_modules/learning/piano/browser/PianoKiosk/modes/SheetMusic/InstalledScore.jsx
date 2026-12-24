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

export async function readInstalledScore(id, { signal } = {}) {
  const ensureActive = () => { if (signal?.aborted) throw new Error('Score unavailable'); };
  const item = await DaysideAPI(itemPath(id), {}, 'GET', { signal });
  ensureActive();
  if (item?.id !== id || item.kind !== 'score' || item.reader !== 'sheet-music' || item.readerVersion !== '1') throw new Error('Score unavailable');
  const scores = item.assets.filter(a => a.role === 'score' && a.mime === 'application/vnd.recordare.musicxml+xml');
  const plans = item.assets.filter(a => a.role === 'practice' && a.mime === 'application/json');
  if (scores.length !== 1 || plans.length !== 1 || !scores[0].children.includes(plans[0].id)) throw new Error('Score unavailable');
  const [xml, rawPlan] = await Promise.all([scores[0], plans[0]].map(a => {
    if (!/^[a-f0-9]{64}$/.test(a.sha256)) throw new Error('Score unavailable');
    return DaysideAPIText(`api/v1/starter-library/assets/${encodeURIComponent(a.id)}/${a.sha256}`, { signal });
  }));
  ensureActive();
  const plan = JSON.parse(rawPlan);
  const hash = sha256(xml).toString();
  if (hash !== scores[0].sha256 || sha256(rawPlan).toString() !== plans[0].sha256 || plan.scoreId !== id
      || !approvedSegments(plan, hash, id)) throw new Error('Score unavailable');
  const current = await DaysideAPI(itemPath(id), {}, 'GET', { signal });
  ensureActive();
  if (edition(current) !== edition(item)) throw new Error('Score unavailable');
  return { item: current, xml, plan };
}

// Each complete revalidation has a deadline, even when a fetch never settles.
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
        if (openedEdition && openedEdition !== currentEdition) throw new Error('Score unavailable');
        openedEdition = currentEdition;
        if (!cancelled && !current.signal.aborted) { setState(value); timer = setTimeout(check, RECHECK_MS); }
      } catch {
        current.abort();
        if (!cancelled) setState(false);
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
