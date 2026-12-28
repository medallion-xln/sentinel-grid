/**
 * Sentinel Grid v0.1.0 — Canonical Node 22 Zero-Dependency INT8 Neural Kernel
 *
 * Official v0.1.0 release of the 8-hop recurrent Geometric & Physics-Informed
 * Universal Graph Transformer (promoted from research checkpoint UGT v11, 2.0 MB INT8).
 *
 * Strict R0 ESM — pure Float32Array math, zero external npm dependencies.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUgtV9PhysicsKernel } from './ugt-v9-physics-kernel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const SENTINEL_GRID_VERSION = '0.1.0';
export const SENTINEL_GRID_LINEAGE = 'UGT v11 (8-hop recurrent geometric/physics AlphaZero)';
export const DEFAULT_SENTINEL_GRID_V010_WEIGHTS = path.resolve(
  __dirname,
  '../../../../releases/sentinel-grid-v0.1.0/sentinel_grid_v0_1_0_int8.json',
);

export function loadSentinelGridV010Kernel(weightsPath = DEFAULT_SENTINEL_GRID_V010_WEIGHTS) {
  const kernel = loadUgtV9PhysicsKernel(weightsPath);
  return {
    ...kernel,
    version: SENTINEL_GRID_VERSION,
    lineage: SENTINEL_GRID_LINEAGE,
    engineId: `sentinel-grid-neural-v${SENTINEL_GRID_VERSION}`,
  };
}
