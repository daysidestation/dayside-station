// Node host dependencies only. Calculator transfers and relay firmware contain no JS.
export {
  encodeTi86ContinuationCodebook,
} from "../server/adapters/schoolcalc/ti86/Ti86ContinuationCodebook.mjs";
export {
  TI86_NATIVE_SNAPSHOT_MAX_BYTES,
  TI86_NATIVE_SNAPSHOT_VARIABLE,
  decodeTi86NativeSnapshot,
  encodeTi86NativeSnapshot,
} from "../server/adapters/schoolcalc/ti86/Ti86NativeSnapshotCodec.mjs";
export {
  Ti86NativeToolMapper,
  TI86_NATIVE_SNAPSHOT_RESOURCE,
} from "../server/adapters/schoolcalc/ti86/Ti86NativeToolMapper.mjs";
export {
  TI86_SCHOOLCALC_CLIENT_CAPABILITIES,
  TI86_SCHOOLCALC_RUNTIME_MODULE_BITS,
  TI86_SCHOOLCALC_RUNTIME_MODULE_FULL_MASK,
  Ti86SchoolCalcCodec,
  crc16Ccitt,
  decodeTi86Acknowledgements,
  decodeTi86DeliveryRequestRecord,
  decodeTi86Envelope,
  decodeTi86InstalledState,
  decodeTi86InteractionRequest,
  decodeTi86InteractionResponse,
  decodeTi86LearnerRoster,
  decodeTi86ProgressProjection,
  decodeTi86ResultQueueRecord,
  decodeTi86StudyAcknowledgement,
  decodeTi86StudyEntry,
  decodeTi86StudyPrescription,
  decodeTi86SyncManifest,
  encodeTi86DeliveryRequests,
  encodeTi86DeviceInfo,
  encodeTi86Envelope,
  encodeTi86InteractionRequest,
  encodeTi86ResultQueue,
  encodeTi86ResultRecord,
  encodeTi86StudyAcknowledgement,
  encodeTi86StudyEntry,
  encodeTi86StudyPrescription,
  ti86ArtifactVariableName,
  ti86GenerationKey,
} from "../server/adapters/schoolcalc/ti86/Ti86SchoolCalcCodec.mjs";
export {
  TI86_SCHOOLCALC_LIMITS,
} from "../server/adapters/schoolcalc/ti86/Ti86SchoolCalcLimits.mjs";
