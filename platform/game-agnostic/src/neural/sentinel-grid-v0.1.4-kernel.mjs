/**
 * Sentinel Grid v0.1.4 — Canonical Node 22 Zero-Dependency INT8 Neural Kernel
 *
 * Official v0.1.4 release: Imperfect-Information Paired-Experimentation &
 * Zero-Conflict Coordination (`cinema-grid` transfer) warm-started directly
 * from official Sentinel Grid v0.1.3 INT8 (8-hop recurrent, 1,963.5 KB INT8).
 *
 * Strict R0 ESM — pure Float32Array math, zero external npm dependencies.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUgtV9PhysicsKernel } from './ugt-v9-physics-kernel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const SENTINEL_GRID_VERSION = '0.1.4';
export const SENTINEL_GRID_LINEAGE =
  'Imperfect-Information Paired-Experimentation (cinema-grid) warm-started from Sentinel Grid v0.1.3 (8-hop recurrent)';
export const DEFAULT_SENTINEL_GRID_V014_WEIGHTS = path.resolve(
  __dirname,
  '../../../../releases/sentinel-grid-v0.1.4/sentinel_grid_v0_1_4_int8.json',
);

export function loadSentinelGridV014Kernel(weightsPath = DEFAULT_SENTINEL_GRID_V014_WEIGHTS) {
  const kernel = loadUgtV9PhysicsKernel(weightsPath);
  return {
    ...kernel,
    version: SENTINEL_GRID_VERSION,
    lineage: SENTINEL_GRID_LINEAGE,
    engineId: `sentinel-grid-neural-v${SENTINEL_GRID_VERSION}`,
  };
}
