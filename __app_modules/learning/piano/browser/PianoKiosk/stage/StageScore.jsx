import { useCallback } from 'react';
import { SheetMusic } from '../modes/SheetMusic/SheetMusic.jsx';
import { useStage } from './StageContext.js';

/**
 * The Sheet Music mode. A stage command names its score's page, so the same score
 * sent twice starts over, and the command is answered by how its music loaded.
 */
export default function StageScore() {
  const { scoreId, scoreLoaded } = useStage();
  const onLoad = useCallback((ok) => scoreLoaded(scoreId, ok), [scoreLoaded, scoreId]);
  return <SheetMusic key={scoreId ?? 'own'} onLoad={scoreId ? onLoad : undefined} />;
}
