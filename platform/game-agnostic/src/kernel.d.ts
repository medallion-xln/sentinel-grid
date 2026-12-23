import type {
  AdapterManifest,
  ObservationPacket,
  ActionDescriptor,
  TransitionContext,
  TransitionResult,
  OutcomePacket,
  SnapshotImportContext,
  GameAdapter,
  JsonValue,
} from './index.d.ts';

export type {
  AdapterManifest,
  ObservationPacket,
  ActionDescriptor,
  TransitionContext,
  TransitionResult,
  OutcomePacket,
  SnapshotImportContext,
  GameAdapter,
  JsonValue,
};

export const CONTRACT_VERSION: number;
export const KERNEL_VERSION: string;
export const RECOMMENDATION_VERSION: number;
export const ROOT_PUCT_ENGINE_ID: string;
export const SNAPSHOT_CONTRACT_VERSION: number;

export function defineAdapter<State>(adapter: GameAdapter<State>): Readonly<GameAdapter<State>>;
export function recommend<State>(args: {
  adapter: GameAdapter<State>;
  state: State;
  observerId: string;
  simulations?: number;
  seed?: bigint | number | string;
  cPuct?: number;
  expertContext?: Record<string, unknown> | null;
  verifyMutations?: boolean;
}): Readonly<Record<string, unknown>>;
export function replayRecommendation<State>(args: {
  adapter: GameAdapter<State>;
  state: State;
  recommendation: Record<string, unknown>;
  expertContext?: Record<string, unknown> | null;
}): Record<string, unknown>;
export function runAdapterConformance<State>(adapter: GameAdapter<State>, options?: {
  seed?: bigint | number | string;
  observerId?: string;
  simulations?: number;
  cPuct?: number;
}): Record<string, unknown>;

export function canonicalize(value: unknown): unknown;
export function stableStringify(value: unknown): string;
export function sha256(value: unknown): string;
export function compareCodeUnits(a: string, b: string): -1 | 0 | 1;
export function deepFreeze<T>(value: T): Readonly<T>;
