/** The latest worksheets as they came out of the printer: Admin, School, Virtual console opens them. */
import path from 'node:path';
import { VirtualLaserPrinterAdapter } from '../../../__backend/src/1_adapters/hardware/laser-printer/VirtualLaserPrinterAdapter.mjs';
import { createSchoolAssetResolver } from '../../../__app_modules/learning/school/server/adapters/documents/FilesystemSchoolAssetResolver.mjs';
import { createYamlBankReader } from '../../../__app_modules/learning/school/server/adapters/documents/YamlBankReader.mjs';
import { RenderIssuedWorksheetArtifact } from '../../../__app_modules/learning/school/server/application/documents/RenderIssuedWorksheetArtifact.mjs';
import { RenderPrintDocument } from '../../../__app_modules/learning/school/server/application/documents/RenderPrintDocument.mjs';
import { createPrintDocumentRendering } from '../../../__app_modules/learning/school/server/rendering/documents/PrintDocumentRendering.mjs';

/**
 * Prints today's sheets and those of the last school day before it, each once.
 * `sheets` are `{ artifactId, unitId, learnerId, day, at }`.
 */
export async function printLatest({ dataDir, today, sheets, artifacts, documents, logger }) {
  let at = null;
  const printer = new VirtualLaserPrinterAdapter({
    captureDir: path.join(dataDir, 'household/school/artifacts/captures/laser'), logger, clock: () => new Date(at),
  });
  const printed = new Set(printer.listJobs().map(job => job.jobName));
  const since = sheets.map(sheet => sheet.day).filter(day => day < today).sort().at(-1) ?? today;
  const waiting = sheets.filter(sheet => sheet.day >= since).sort((a, b) => a.at.localeCompare(b.at))
    .map(sheet => ({ ...sheet, jobName: `school-${sheet.unitId}-${sheet.artifactId}` })) // as School names them
    .filter(({ jobName }) => !printed.has(jobName));
  if (!waiting.length) return 0;
  const resolveAsset = createSchoolAssetResolver({ rootDir: path.join(dataDir, 'content/assets'), logger });
  const worksheet = new RenderIssuedWorksheetArtifact({
    issuedArtifacts: artifacts,
    renderPrintDocument: new RenderPrintDocument({
      rendering: createPrintDocumentRendering({ resolveAsset }), repository: documents, banks: createYamlBankReader({ dataDir }),
    }),
  });
  let count = 0;
  for (const { artifactId, learnerId, jobName, at: when } of waiting) {
    if (!await artifacts.get(artifactId)) continue;
    const { bytes, duplex } = await worksheet.execute({ artifactId });
    at = when;
    await printer.printPdf(bytes, { jobName, user: learnerId, duplex });
    count += 1;
  }
  return count;
}
