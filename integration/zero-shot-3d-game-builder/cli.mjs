#!/usr/bin/env node
/**
 * CLI: Build a Playable 3D Physics Game Zero-Shot with Sentinel Grid v0.1.3
 *
 * Usage:
 *   node integration/zero-shot-3d-game-builder/cli.mjs "Orbital gravity rescue with energy relays" --out ./my-3d-game
 */
import path from 'node:path';
import { architect3DGameZeroShot } from './builder.mjs';
import { writePlayable3DGameBundle } from './renderer-template.mjs';

const args = process.argv.slice(2);
let concept = 'Orbital gravity rescue with Kirchhoff energy relays and asteroid hazards';
let outDir = path.resolve(process.cwd(), 'integration/zero-shot-3d-game-builder/generated/orbital-rescue');
let seed = 42;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out' && args[i + 1]) outDir = path.resolve(args[++i]);
  else if (args[i] === '--seed' && args[i + 1]) seed = Number(args[++i]);
  else if (!args[i].startsWith('--')) concept = args[i];
}

const spec = architect3DGameZeroShot({ concept, seed });
const files = writePlayable3DGameBundle(spec, outDir);
console.log(JSON.stringify({
  title: spec.title,
  sentinelVersion: spec.sentinelVersion,
  files,
  entities: spec.entities.length,
  energyLinks: spec.energyLinks.length,
  architectMeta: spec.architectMeta,
}, null, 2));
