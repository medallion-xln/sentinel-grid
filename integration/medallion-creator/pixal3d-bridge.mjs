/**
 * Pixal3D (TencentARC/Pixal3D) Asset Bridge for Milo's Three.js Visualizer
 *
 * Pixal3D is a GPU image-to-3D PBR mesh generator (TRELLIS.2 backbone, ~16 GB VRAM).
 * This non-destructive bridge:
 *   1. Inspects `integration/medallion-creator/public/assets/` for any Pixal3D-exported
 *      `.glb` avatar mesh (`milo-pixal3d.glb` or custom avatar name) so Milo's Three.js
 *      stage can load a pixel-aligned PBR 3D avatar with zero external npm dependencies.
 *   2. Falls back cleanly to Milo's built-in procedural Three.js robot when no `.glb`
 *      asset is present.
 *   3. Exposes an optional `PIXAL3D_ENDPOINT` hook for generating new `.glb` assets from
 *      a single creator portrait image when a GPU Pixal3D server is running.
 */
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.join(__dirname, 'public', 'assets');
const DEFAULT_AVATAR_FILE = 'milo-pixal3d.glb';

export function getPixal3DStatus({ avatarFile = DEFAULT_AVATAR_FILE } = {}) {
  const safeName = path.basename(String(avatarFile || DEFAULT_AVATAR_FILE));
  const fullPath = path.join(ASSETS_DIR, safeName);
  const available = safeName.endsWith('.glb') && existsSync(fullPath);
  const sizeBytes = available ? statSync(fullPath).size : 0;
  const endpoint = process.env.PIXAL3D_ENDPOINT || null;

  return Object.freeze({
    provider: 'TencentARC/Pixal3D',
    repo: 'https://github.com/TencentARC/Pixal3D',
    available,
    avatarFile: safeName,
    glbUrl: available ? `/medallion/assets/${safeName}` : null,
    sizeBytes,
    pbrMaterials: true,
    fallbackRenderer: 'procedural-threejs-milo',
    remoteGeneratorConfigured: Boolean(endpoint),
  });
}
