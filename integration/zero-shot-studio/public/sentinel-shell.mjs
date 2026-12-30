/**
 * Sentinel Studio Shared UI Shell & Depth/Accessibility Sync (`sentinel-shell.mjs`)
 * =================================================================================
 * Unifies Guided / Direct / Analytical / Custom depth modes and accessibility
 * preferences across `/medallion/`, `/workspace/`, and `/zeroshot/`, plus grounded
 * state-aware "Next Step" chips that never overwrite a user's unsent draft.
 */
export const PREFS_KEY = 'sentinel-studio-prefs-v1';
export const DEPTH_MODES = Object.freeze(['guided', 'direct', 'analytical', 'custom']);

export const DEFAULT_PREFS = Object.freeze({
  depth: 'direct',
  highContrast: false,
  reducedMotion: false,
  largerText: false,
  freeTab: false,
});

export function loadStudioPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return {
      ...DEFAULT_PREFS,
      ...saved,
      depth: DEPTH_MODES.includes(saved.depth) ? saved.depth : DEFAULT_PREFS.depth,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveStudioPrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function applyStudioPrefs(prefs, root = document.documentElement) {
  const mode = DEPTH_MODES.includes(prefs.depth) ? prefs.depth : 'direct';
  root.dataset.depth = mode;
  root.classList.toggle('high-contrast', Boolean(prefs.highContrast));
  root.classList.toggle('less-motion', Boolean(prefs.reducedMotion) || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  root.classList.toggle('larger-text', Boolean(prefs.largerText));
  root.classList.toggle('free-tab', Boolean(prefs.freeTab));
  return mode;
}

/**
 * Generates 2-3 grounded next-step chips based on the live world IR & runtime state.
 * Clicking a chip only fills an empty input or triggers a safe local UI toggle —
 * it NEVER overwrites text the user has already typed.
 */
export function buildGroundedNextSteps(ir, rtState, audioState = {}) {
  if (!ir || !rtState) {
    return [
      { id: 'ex-cave', label: 'Try dark cave echolocation', kind: 'fill-prompt', value: 'Put me in a dark cave where I can only see the walls for a second after I clap. Let me find the exit by listening for dripping water. Give me a visual cue too.', benefit: 'Tests timed wall reveals, spatial audio panning, and visual backup cues.' },
      { id: 'ex-greenhouse', label: 'Try floating greenhouse', kind: 'fill-prompt', value: 'Pilot a floating greenhouse over a canyon. Wind changes direction as water is collected. Deliver living seedlings before the tank empties.', benefit: 'Tests resource trade-offs and environmental rules.' },
    ];
  }
  const chips = [];
  if (audioState.revealDurationMs !== 3000) {
    chips.push({
      id: 'patch-3s',
      label: 'Change reveal to 3 seconds',
      kind: 'fill-patch',
      value: 'Change the reveal to three seconds',
      benefit: 'Extends wall visibility to 3,000 ms while preserving your position and layout.',
    });
  }
  if (!audioState.muted) {
    chips.push({
      id: 'toggle-mute',
      label: 'Mute audio & keep visual cue',
      kind: 'toggle-mute',
      benefit: 'Silences WebAudio panning while keeping directional visual cues active.',
    });
  }
  chips.push({
    id: 'export-json',
    label: 'Export replayable JSON',
    kind: 'export',
    benefit: 'Downloads a portable, deterministic copy of this world and its current state.',
  });
  return chips.slice(0, 3);
}
