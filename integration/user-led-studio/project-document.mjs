/**
 * Sentinel Studio — Versioned Portable Project Document & State Manager (v1.0.0)
 * ==============================================================================
 * Features:
 *   - Scoped to (ownerId, projectId, chatId) with strict cross-project isolation
 *   - Revision tokens reject stale suggestions & late model responses on switch
 *   - Full Undo / Redo / Save / Duplicate / Reset / Delete lifecycle
 *   - Four depth modes (Guided, Direct, Analytical, Custom) with independent
 *     controls (reading level, language, pace, visual density, number format,
 *     audio, math detail) — NEVER infers/stores IQ, NEVER restricts tools
 *   - `trainOnPrivateProjects: false` by default
 */
import { randomUUID } from 'node:crypto';
import { hashData, sanitizeText } from './data-engine.mjs';

export const PROJECT_SCHEMA_VERSION = 'sentinel.user-project.v1';
export const DEPTH_MODES = Object.freeze(['Guided', 'Direct', 'Analytical', 'Custom']);

export const DEFAULT_BRAND = Object.freeze({
  brandName: 'Untitled Studio',
  initials: 'US',
  logoMode: 'initials', // 'initials' | 'upload' | 'none'
  logoSvg: null,
  paletteId: 'slate-cyan',
  colors: Object.freeze({
    bg: '#f8fafc',
    surface: '#ffffff',
    ink: '#0f172a',
    primary: '#0284c7',
    accent: '#06b6d4',
    muted: '#475569',
    border: '#cbd5e1',
  }),
  typography: 'Manrope, system-ui, sans-serif',
  spacing: 'comfortable',
  theme: 'light', // 'light' | 'dark'
  tone: 'clear-grounded',
  footerText: '',
  watermark: false,
  chartStyle: 'clean',
  canvasPreset: 'landscape', // 'square' | 'portrait' | 'landscape' | 'print'
});

export const ACCESSIBLE_PALETTES = Object.freeze({
  'pine-ivory': {
    id: 'pine-ivory',
    label: 'Pine & Ivory',
    bg: '#faf8f2',
    surface: '#ffffff',
    ink: '#132a1e',
    primary: '#1b5e3a',
    accent: '#3a8c5c',
    muted: '#466152',
    border: '#cdd9cf',
  },
  'slate-cyan': {
    id: 'slate-cyan',
    label: 'Slate & Cyan',
    bg: '#f4f8fb',
    surface: '#ffffff',
    ink: '#0f172a',
    primary: '#0e7490',
    accent: '#0891b2',
    muted: '#475569',
    border: '#cbd5e1',
  },
  'ink-lime': {
    id: 'ink-lime',
    label: 'Ink & Lime',
    bg: '#f8faf4',
    surface: '#ffffff',
    ink: '#111827',
    primary: '#3f6212',
    accent: '#65a30d',
    muted: '#374151',
    border: '#d1d5db',
  },
  'cobalt-mist': {
    id: 'cobalt-mist',
    label: 'Cobalt & Mist',
    bg: '#f5f7ff',
    surface: '#ffffff',
    ink: '#0f172a',
    primary: '#1d4ed8',
    accent: '#3b82f6',
    muted: '#475569',
    border: '#c7d2fe',
  },
  'terracotta-cream': {
    id: 'terracotta-cream',
    label: 'Terracotta & Cream',
    bg: '#fdf8f3',
    surface: '#ffffff',
    ink: '#291711',
    primary: '#b45309',
    accent: '#d97706',
    muted: '#5c4033',
    border: '#e7d5c5',
  },
});

export function defaultDepthConfig(mode = 'Direct') {
  const m = DEPTH_MODES.includes(mode) ? mode : 'Direct';
  return {
    mode: m,
    readingLevel: m === 'Guided' ? 'plain' : m === 'Analytical' || m === 'Custom' ? 'technical' : 'standard',
    language: 'en',
    pace: m === 'Guided' ? 'step-by-step' : 'standard',
    visualDensity: m === 'Guided' ? 'spacious' : m === 'Analytical' ? 'dense' : 'balanced',
    numberFormat: m === 'Analytical' || m === 'Custom' ? 'exact-with-denominators' : 'compact',
    audioNarration: false,
    mathDetail: m === 'Analytical' || m === 'Custom' ? 'full-formulas' : 'summary',
    accessibility: {
      highContrast: false,
      largerText: m === 'Guided',
      reducedMotion: false,
      freeTabNavigation: false,
      synchronizedTable: true,
    },
  };
}

export function createBlankProject({
  ownerId = 'local-user',
  chatId = `chat-${randomUUID().slice(0, 8)}`,
  projectId = `proj-${randomUUID().slice(0, 8)}`,
  mode = 'Direct',
} = {}) {
  const now = new Date().toISOString();
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    projectId,
    ownerId,
    chatId,
    revision: 0,
    revisionToken: hashData(`${projectId}:0:${now}`).slice(0, 16),
    createdAt: now,
    updatedAt: now,
    privacy: {
      onDeviceOnly: true,
      trainOnPrivateProjects: false,
      publishByDefault: false,
      hiddenColumns: [],
    },
    activeDomain: 'blank-user-workspace',
    brief: {
      goal: '',
      audience: '',
      entityTypes: [],
      units: '',
      timeZone: 'UTC',
      constraints: [],
      acceptableTradeOffs: [],
      unknowns: [],
      requestedOutput: '',
    },
    sources: [],
    table: null,
    transformations: [],
    derived: null,
    decisionRules: [],
    chartSpec: {
      chartType: 'column chart',
      title: 'Untitled chart',
      xField: null,
      yField: null,
      sortOrder: 'source',
      filters: [],
      annotations: [],
      showLegend: true,
      showLabels: true,
      showFormula: mode === 'Analytical' || mode === 'Custom',
      referenceLines: [],
      canvasPreset: 'landscape',
    },
    brand: structuredClone(DEFAULT_BRAND),
    presentation: defaultDepthConfig(mode),
    simulationState: null,
    seeds: [],
    pendingSuggestion: null,
    revisions: [],
    evidence: [],
  };
}

/**
 * Multi-project store with strict project isolation, undo/redo stacks,
 * duplicate, reset, delete, and stale-token rejection.
 */
export class ProjectStore {
  constructor() {
    this.projects = new Map();
    this.undoStacks = new Map();
    this.redoStacks = new Map();
    this.activeProjectId = null;
  }

  create(opts = {}) {
    const doc = createBlankProject(opts);
    this.projects.set(doc.projectId, doc);
    this.undoStacks.set(doc.projectId, []);
    this.redoStacks.set(doc.projectId, []);
    this.activeProjectId = doc.projectId;
    return structuredClone(doc);
  }

  get(projectId = this.activeProjectId) {
    const doc = this.projects.get(projectId);
    return doc ? structuredClone(doc) : null;
  }

  switchTo(projectId) {
    if (!this.projects.has(projectId)) throw new Error(`Unknown project: ${projectId}`);
    // Invalidate pending suggestions on switch to prevent stale cross-project actions
    const prev = this.projects.get(this.activeProjectId);
    if (prev) prev.pendingSuggestion = null;
    this.activeProjectId = projectId;
    const next = this.projects.get(projectId);
    next.pendingSuggestion = null;
    return structuredClone(next);
  }

  /**
   * Commits an atomic mutation to a project. Rejects late responses whose
   * expectedRevisionToken does not match the current project state!
   */
  commit(projectId, mutator, { reason = 'edit', expectedRevisionToken = null } = {}) {
    const current = this.projects.get(projectId);
    if (!current) throw new Error(`Project not found: ${projectId}`);
    if (expectedRevisionToken && expectedRevisionToken !== current.revisionToken) {
      return { applied: false, staleRejected: true, reason: 'Stale revision token rejected' };
    }
    this.undoStacks.get(projectId).push(structuredClone(current));
    this.redoStacks.set(projectId, []);

    const next = structuredClone(current);
    mutator(next);
    next.revision += 1;
    next.updatedAt = new Date().toISOString();
    next.revisionToken = hashData(`${projectId}:${next.revision}:${next.updatedAt}`).slice(0, 16);
    next.revisions.push({
      revision: next.revision,
      reason: sanitizeText(reason),
      timestamp: next.updatedAt,
      token: next.revisionToken,
    });
    this.projects.set(projectId, next);
    return { applied: true, staleRejected: false, project: structuredClone(next) };
  }

  undo(projectId = this.activeProjectId) {
    const stack = this.undoStacks.get(projectId);
    if (!stack || !stack.length) return null;
    const cur = this.projects.get(projectId);
    this.redoStacks.get(projectId).push(structuredClone(cur));
    const prev = stack.pop();
    this.projects.set(projectId, prev);
    return structuredClone(prev);
  }

  redo(projectId = this.activeProjectId) {
    const stack = this.redoStacks.get(projectId);
    if (!stack || !stack.length) return null;
    const cur = this.projects.get(projectId);
    this.undoStacks.get(projectId).push(structuredClone(cur));
    const next = stack.pop();
    this.projects.set(projectId, next);
    return structuredClone(next);
  }

  duplicate(projectId = this.activeProjectId) {
    const src = this.projects.get(projectId);
    if (!src) throw new Error(`Project not found: ${projectId}`);
    const copy = structuredClone(src);
    copy.projectId = `proj-${randomUUID().slice(0, 8)}`;
    copy.chatId = `chat-${randomUUID().slice(0, 8)}`;
    copy.updatedAt = new Date().toISOString();
    copy.revisionToken = hashData(`${copy.projectId}:${copy.revision}:${copy.updatedAt}`).slice(0, 16);
    copy.pendingSuggestion = null;
    this.projects.set(copy.projectId, copy);
    this.undoStacks.set(copy.projectId, []);
    this.redoStacks.set(copy.projectId, []);
    return structuredClone(copy);
  }

  reset(projectId = this.activeProjectId) {
    const src = this.projects.get(projectId);
    if (!src) throw new Error(`Project not found: ${projectId}`);
    const fresh = createBlankProject({
      ownerId: src.ownerId,
      projectId: src.projectId,
      chatId: src.chatId,
      mode: src.presentation.mode,
    });
    this.undoStacks.get(projectId).push(structuredClone(src));
    this.redoStacks.set(projectId, []);
    this.projects.set(projectId, fresh);
    return structuredClone(fresh);
  }

  delete(projectId) {
    this.projects.delete(projectId);
    this.undoStacks.delete(projectId);
    this.redoStacks.delete(projectId);
    if (this.activeProjectId === projectId) {
      this.activeProjectId = this.projects.keys().next().value || null;
    }
  }

  /** Exports editable project JSON while stripping hidden columns & private identifiers by default. */
  exportPortableJson(projectId = this.activeProjectId, { includeHidden = false } = {}) {
    const doc = this.get(projectId);
    if (!doc) throw new Error(`Project not found: ${projectId}`);
    const out = structuredClone(doc);
    out.ownerId = 'redacted-local-owner';
    if (!includeHidden && out.table && out.privacy.hiddenColumns.length > 0) {
      const hidden = new Set(out.privacy.hiddenColumns);
      out.table.rows = out.table.rows.map((r) => {
        const clean = {};
        for (const [k, v] of Object.entries(r)) if (!hidden.has(k)) clean[k] = v;
        return clean;
      });
    }
    return JSON.stringify(out, null, 2);
  }
}
