/* Stable public surface for @sentinel-grid/kernel.
 *
 * Exposes only the game-agnostic R0 decision-intelligence kernel primitives
 * (contracts, determinism, authority, Prime search, replay, conformance, and
 * core experts) without stage-specific certification or research harnesses.
 */

export {
  CONTRACT_VERSION,
  KERNEL_VERSION,
  RECOMMENDATION_VERSION,
  ROOT_PUCT_ENGINE_ID,
  SNAPSHOT_CONTRACT_VERSION,
} from './core/constants.js';

export {
  SentinelGridError,
  ContractError,
  AuthorityError,
  ConformanceError,
  ReplayError,
  SnapshotIngestionError,
} from './core/errors.js';

export {
  canonicalize,
  stableStringify,
  sha256,
  normalizeSeed,
  deriveSeed,
  createSeededRandom,
  seededUnitFloat,
  randomInt,
  deepFreeze,
  compareCodeUnits,
} from './core/determinism.js';

export {
  validateAdapterManifest,
  validateObservationPacket,
  validateActionDescriptor,
  validateLegalActions,
  validateTransitionResult,
  validateOutcomePacket,
  validateAdapter,
  validateJsonValue,
  findProhibitedExecutionMembers,
  actionKey,
  assertActionIsLegal,
} from './core/contracts.js';

export {
  AuthorityTier,
  defaultAuthorityPolicy,
  assertEvaluationOnly,
  denyExecution,
} from './core/authority.js';

export { defineAdapter } from './sdk/define-adapter.js';
export { replayRecommendation } from './sdk/replay.js';
export { recommend } from './prime/root-puct.js';
export { runAdapterConformance } from './lab/conformance.js';
export { ProductionAdapterRegistry } from './sdk/adapter-registry.js';
export { ProductionSnapshotIngestion } from './sdk/snapshot-ingestion.js';

export {
  ORACLE_EXPERT_ID,
  ORACLE_EXPERT_VERSION,
  evaluateOracle,
  oracleManifest,
} from './experts/oracle.js';

export {
  NEXUS_EXPERT_ID,
  NEXUS_EXPERT_VERSION,
  NEXUS_EDGE_KINDS,
  evaluateNexus,
  nexusManifest,
} from './experts/nexus.js';
