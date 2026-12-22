import { useReadingActivity } from '../../../../../../../__capabilities/playback/browser/readalong.mjs';
import { convertVersesToScriptureData, scriptureDataToJSX } from "../../../../../../../__capabilities/content-catalog/browser/providers/scripture-guide.jsx";

export default function ScriptureSection({ data }) {
  const first = Array.isArray(data?.blocks) && data.blocks[0];
  useReadingActivity({
    workId: first && (data.contentId ?? (first.verse_id != null ? 'scripture:' + first.verse_id : null)),
    chapter: Number(first?.chapter ?? data?.chapter), verse: Number(first?.verse), narrator: data?.narrator,
  });
  if (!data?.blocks || !Array.isArray(data.blocks)) return null;

  const blocks = convertVersesToScriptureData(data.blocks);
  return (
    <div className="detail-scripture">
      {scriptureDataToJSX(blocks)}
    </div>
  );
}
