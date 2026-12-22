/** Installed composition entry; owner implementations stay private. */
export { createSchoolLifecycleRuntime } from './composition/lifecycle-runtime.mjs';
export { createSchoolLifecycleLogger } from './composition/schoolLifecycleDiagnostics.mjs';
export { isSchoolLifecycleEnabled } from './composition/schoolConfigured.mjs';
