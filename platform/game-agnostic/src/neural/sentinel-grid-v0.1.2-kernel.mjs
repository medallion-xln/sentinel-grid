/**
 * Sentinel Grid v0.1.2 — Canonical Node 22 Zero-Dependency INT8 Neural Kernel
 *
 * Official v0.1.2 release: AlphaProof Nexus formal proof-DAG structural distillation
 * on top of Sentinel Grid v0.1.1 (8-hop recurrent Geometric & Physics-Informed
 * Graph Transformer, 1,963.4 KB INT8).
 *
 * Strict R0 ESM — pure Float32Array math, zero external npm dependencies.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUgtV9PhysicsKernel } from './ugt-v9-physics-kernel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const SENTINEL_GRID_VERSION = '0.1.2';
export const SENTINEL_GRID_LINEAGE = 'AlphaProof Nexus Proof-DAG Distillation on Sentinel Grid v0.1.1 (8-hop recurrent)';
export const DEFAULT_SENTINEL_GRID_V012_WEIGHTS = path.resolve(
  __dirname,
  '../../../../releases/sentinel-grid-v0.1.2/sentinel_grid_v0_1_2_int8.json',
);

export function loadSentinelGridV012Kernel(weightsPath = DEFAULT_SENTINEL_GRID_V012_WEIGHTS) {
  const kernel = loadUgtV9PhysicsKernel(weightsPath);
  return {
    ...kernel,
    version: SENTINEL_GRID_VERSION,
    lineage: SENTINEL_GRID_LINEAGE,
    engineId: `sentinel-grid-neural-v${SENTINEL_GRID_VERSION}`,
  };
}
