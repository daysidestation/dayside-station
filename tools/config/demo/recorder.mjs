/** Offline calibration only. No device, learning session or practice credit. */
import fs from 'node:fs';
import path from 'node:path';
import { writeMidi } from 'midi-file';
import { FsJamCorderArchive } from '../../../__app_modules/learning/piano/server/adapters/jamcorder/FsJamCorderArchive.mjs';
import { loadYamlForUpdate } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { archiveRelPathForStone, parseMidiRecordingStone } from '../../../__backend/src/2_domains/midi/MidiRecordingStoneCodec.mjs';
import { readContent } from './content.mjs';
import { dayName } from './household/files.mjs';
import { openWindow } from './household/progress.mjs';
import { localToIso } from './localTime.mjs';
import { historyDates } from './script.mjs';

const players = readContent('piano/players');
const learners = readContent('piano/practice').practice.map(({ who }) => players[who]);

function keyCheck(day, timeZone, performerName) {
  const instant = Date.parse(localToIso(day + ' 17:00:00', timeZone));
  const localOffset = (Date.parse(day + 'T17:00:00Z') - instant) / 60_000;
  const dateId = day.replaceAll('-', '');
  const header = {
    jmxVersion: '1.0', stoneIdx: 1, stoneUuid: '00000000-0000-4000-8000-0001' + dateId,
    time: { timeSource: 'simulated', unixtime: instant / 1000, localOffset },
    asset: { assetIdx: Number(dateId), assetUuid: '00000000-0000-4000-8000-0002' + dateId, midiPath: '/JAMC/demo-key-' + day + '.mid' },
    identities: { jamcorderName: 'Simulated piano recorder', performerName },
    position: { fileOffset: 22, msgOffset: 0, tmptOffset: 0 },
    tempo: { tpqn: 480, mpqn: 500000 },
    sound: { state: 'silent', dur: 999999999 }, notes: {},
  };
  const data = Buffer.from('\0jmxStoneHdr' + JSON.stringify(header, null, '\t').replace(/": /g, '":\t'), 'latin1');
  return Buffer.from(writeMidi({
    header: { format: 0, ticksPerBeat: header.tempo.tpqn },
    tracks: [[
      { deltaTime: 0, type: 'sequencerSpecific', data },
      { deltaTime: 0, type: 'setTempo', microsecondsPerBeat: header.tempo.mpqn },
      { deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: 60, velocity: 60 },
      { deltaTime: 240, type: 'noteOff', channel: 0, noteNumber: 60, velocity: 0 },
      { deltaTime: 0, type: 'endOfTrack' },
    ]],
  }));
}

function localPath(base, ...parts) {
  for (const part of parts) {
    base = path.join(base, part);
    if (fs.lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Refusing redirected demo recorder path: ' + base);
    }
  }
  return base;
}

export async function seedRecorder(context) {
  const { mediaDir, timeZone, users = [], dryRun } = context;
  const learner = learners.find(id => users.some(user => user.id === id));
  if (!mediaDir || !learner) return { recordings: 0 };
  const window = openWindow('recorder', context);
  const days = historyDates(window.today).filter(day => dayName(day) === 'tuesday' && window.includes(day, 17 * 60));
  if (!days.length) return { recordings: 0 };

  // The archive treats an unreadable index as empty. Validate before it can save.
  const root = localPath(mediaDir, '.', 'midi', 'piano', 'log', 'jamcorder');
  localPath(root, '_index.yml');
  localPath(root, '_index.yaml');
  const { value = {} } = loadYamlForUpdate(path.join(root, '_index'), index =>
    index?.constructor === Object && Object.values(index).every(item => typeof item === 'string'));
  const reserved = new Set(Object.values(value));
  const archive = new FsJamCorderArchive({ configService: { getMediaDir: () => mediaDir } });
  let recordings = 0;
  for (const day of days) {
    const recordingId = 'demo-key-' + day;
    // An ID already in the index is the household's, even when its file is gone.
    if (Object.hasOwn(value, recordingId) || archive.hasRecording(recordingId)) continue;
    const bytes = keyCheck(day, timeZone, learner);
    const relative = archiveRelPathForStone(parseMidiRecordingStone(bytes));
    if (reserved.has(relative) || fs.existsSync(localPath(root, ...relative.split('/')))) continue;
    if (!dryRun) await archive.archiveRecording({ recordingId }, bytes);
    recordings++;
  }
  if (!dryRun) window.close();
  return { recordings };
}
