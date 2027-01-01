import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ISchoolCalcDeviceRepository } from "../../../application/ports/ISchoolCalcDeviceRepository.mjs";
import { DomainInvariantError } from '#domains/core/errors/index.mjs';
import { SchoolCalcDevice } from "../../../domain/schoolcalc/index.mjs";
import { getLinkStatsIfPresent, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { readSchoolCalcRecord } from './readSchoolCalcRecord.mjs';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;

/** YAML-backed enrolled-device aggregate repository with optimistic revisions. */
export class YamlSchoolCalcDeviceRepository extends ISchoolCalcDeviceRepository {
  #directory; #io; #writeChain = Promise.resolve();

  constructor({ directory, io = {} } = {}) {
    super();
    if (typeof directory !== 'string' || !directory) throw new Error('YamlSchoolCalcDeviceRepository requires directory');
    this.#directory = directory;
    this.#io = { load: io.load ?? readSchoolCalcRecord, save: io.save ?? saveYamlToPathAtomic };
  }

  async getDevice(deviceId) {
    if (typeof deviceId !== 'string' || !SAFE_ID.test(deviceId)) return null;
    return this.#load(deviceId).device;
  }

  async findByCompactId(compactId) { return this.getDevice(compactId); }

  async saveDevice(device, { expectedRevision = null } = {}) {
    const operation = this.#writeChain.then(() => {
      if (typeof device?.deviceId !== 'string' || !SAFE_ID.test(device.deviceId)) {
        throw new Error('SchoolCalc device has an unsafe deviceId');
      }
      // Keep the revision check and atomic replacement in the same turn,
      // including when independent repository instances share this directory.
      const { device: current, state } = this.#load(device.deviceId);
      if (expectedRevision === null && current) {
        throw new DomainInvariantError(`SchoolCalc device '${device.deviceId}' already exists`, {
          code: 'SCHOOLCALC_DEVICE_ALREADY_EXISTS',
        });
      }
      if (expectedRevision !== null && (current?.revision !== expectedRevision
          || !Number.isSafeInteger(device.revision) || device.revision <= expectedRevision)) {
        throw new DomainInvariantError(`SchoolCalc device '${device.deviceId}' revision conflict`, {
          code: 'SCHOOLCALC_DEVICE_REVISION_CONFLICT',
          details: { expectedRevision, actualRevision: current?.revision ?? null },
        });
      }
      const next = { ...state, ...serializeDevice(device) };
      const restored = restoreDevice(next, device.deviceId);
      if (current) assertPreservesEnrollment(current, restored);
      const file = this.#path(device.deviceId);
      if (this.#io.load === readSchoolCalcRecord && getLinkStatsIfPresent(file)?.isSymbolicLink()) {
        throw new Error('Cannot replace a linked SchoolCalc enrollment');
      }
      if (this.#io.save(file, next, { noRefs: true, durable: true, preserveMode: true }) === false) {
        throw new Error('Could not save SchoolCalc enrollment');
      }
      return device;
    });
    this.#writeChain = operation.catch(() => {});
    return operation;
  }

  #path(deviceId) { return path.join(this.#directory, `${deviceId}.yml`); }

  #load(deviceId) {
    const state = this.#io.load(this.#path(deviceId));
    return { state, device: state === null ? null : restoreDevice(state, deviceId) };
  }
}

function restoreDevice(state, deviceId) {
  if (!isRecord(state) || state.deviceId !== deviceId) {
    throw new DomainInvariantError('SchoolCalc enrollment does not match its device file', {
      code: 'SCHOOLCALC_DEVICE_ID_MISMATCH',
    });
  }
  // Only an omitted legacy field can use the aggregate's empty default.
  for (const key of ['learnerBindings', 'deliveryRequests', 'installedArtifactIds', 'desiredArtifactIds', 'revision', 'hasObserved']) {
    if (state[key] === null) throw new Error('Incomplete SchoolCalc enrollment history');
  }
  const device = SchoolCalcDevice.restore(state);
  const report = device.capabilityReport;
  if (typeof device.hasObserved !== 'boolean'
      || (state.capabilityReport != null && (!isRecord(report) || report.platformId !== device.platformId
        || (report.deviceId && report.deviceId !== deviceId)))) {
    throw new Error('Invalid SchoolCalc enrollment observation');
  }
  const seen = new Set();
  for (const row of device.deliveryRequests) {
    // Older single-artifact receipts predate the artifactIds array.
    const ids = row?.artifactIds ?? [row?.artifactId];
    if (!isRecord(row) || !Number.isSafeInteger(row.requestId) || row.requestId < 0 || seen.has(row.requestId)
        || typeof row.recordDigest !== 'string' || !row.recordDigest.trim()
        || !['install', 'remove'].includes(row.action)
        || !Array.isArray(ids) || !ids.length || !ids.every(id => typeof id === 'string' && id.trim())) {
      throw new Error('Invalid SchoolCalc delivery history');
    }
    seen.add(row.requestId);
  }
  return device;
}

// A delivery batch can advance several revisions. No update may reuse a
// compact learner key, discard a retired binding or change a prior receipt.
function assertPreservesEnrollment(current, next) {
  const prior = current.deliveryRequests;
  if (next.platformId !== current.platformId || next.createdAt !== current.createdAt
      || (current.hasObserved && !next.hasObserved)
      || current.learnerBindings.some(binding => {
        const retained = next.resolveLearnerKey(binding.learnerKey);
        return retained?.learnerId !== binding.learnerId || retained.boundAt !== binding.boundAt;
      })
      || !isDeepStrictEqual(next.deliveryRequests.slice(0, prior.length), prior)) {
    throw new DomainInvariantError('SchoolCalc update conflicts with the existing enrollment', {
      code: 'SCHOOLCALC_DEVICE_REVISION_CONFLICT',
    });
  }
}

function serializeDevice(device) {
  return {
    deviceId: device.deviceId,
    label: device.label,
    platformId: device.platformId,
    catalogId: device.catalogId,
    createdAt: device.createdAt,
    lastObservedAt: device.lastObservedAt,
    lastRelayId: device.lastRelayId,
    capabilityReport: device.capabilityReport,
    installedArtifactIds: device.installedArtifactIds,
    desiredArtifactIds: device.desiredArtifactIds,
    deliveryRequests: device.deliveryRequests,
    learnerBindings: device.learnerBindings,
    revision: device.revision,
    hasObserved: device.hasObserved,
  };
}

export default YamlSchoolCalcDeviceRepository;
