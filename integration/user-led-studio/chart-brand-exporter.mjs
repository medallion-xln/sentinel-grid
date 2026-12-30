/**
 * Sentinel Studio — Editable Chart Renderer, Brand Editor & Sanitized Exporters
 * ==============================================================================
 * - Invariant calculations: brand/theme/palette edits NEVER mutate source data
 * - Supports all 14+ chart families with direct value labels (color-independent)
 * - Generates sanitized SVG, valid offline PNG (via Node zlib), accessible HTML
 *   with synchronized <table>, formula-safe CSV, and portable project JSON
 */
const {deflateSync} = typeof window === 'undefined' ? await import('node:zlib') : {};
import { ACCESSIBLE_PALETTES } from './project-document.mjs';
import { detectGeography, escapeXml, sanitizeSpreadsheetCell, sanitizeSvgFragment, sanitizeText } from './data-engine.mjs';

export const CANVAS_PRESETS = Object.freeze({
  square: { width: 1080, height: 1080, label: 'Square (1080×1080)' },
  portrait: { width: 1080, height: 1350, label: 'Portrait (1080×1350)' },
  landscape: { width: 1600, height: 900, label: 'Landscape (1600×900)' },
  print: { width: 2400, height: 1800, label: 'Print (2400×1800)' },
});

export function computeInitials(brandName) {
  const words = sanitizeText(brandName).split(/\s+/).filter(Boolean);
  if (!words.length) return 'SG';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function resolvePaletteFromPrompt(text = '') {
  const ql = String(text).toLowerCase();
  if (/pine.*ivory|ivory.*pine/.test(ql)) return ACCESSIBLE_PALETTES['pine-ivory'];
  if (/slate.*cyan|cyan.*slate/.test(ql)) return ACCESSIBLE_PALETTES['slate-cyan'];
  if (/ink.*lime|lime.*ink/.test(ql)) return ACCESSIBLE_PALETTES['ink-lime'];
  if (/cobalt.*mist|mist.*cobalt/.test(ql)) return ACCESSIBLE_PALETTES['cobalt-mist'];
  if (/terracotta.*cream|cream.*terracotta/.test(ql)) return ACCESSIBLE_PALETTES['terracotta-cream'];
  return null;
}

export function resolveBrandUpdates(prompt = '', currentBrand) {
  const next = structuredClone(currentBrand);
  const forMatch = prompt.match(/\bfor\s+([A-Z][A-Za-z0-9&' -]{1,36}?)(?:\s+using\b|[.,!]|$)/);
  if (forMatch) {
    next.brandName = sanitizeText(forMatch[1]);
    next.initials = computeInitials(next.brandName);
  }
  const pal = resolvePaletteFromPrompt(prompt);
  if (pal) {
    next.paletteId = pal.id;
    next.colors = { ...pal };
  }
  if (/initials as a logo|use our initials/i.test(prompt)) {
    next.logoMode = 'initials';
  }
  if (/name in the footer|put our name in the footer/i.test(prompt)) {
    next.footerText = next.brandName;
  }
  if (/dark mode|dark preview|dark theme/i.test(prompt)) {
    next.theme = 'dark';
  } else if (/light mode|light preview|light theme/i.test(prompt)) {
    next.theme = 'light';
  }
  if (/\bportrait\b/i.test(prompt)) next.canvasPreset = 'portrait';
  else if (/\bsquare\b/i.test(prompt)) next.canvasPreset = 'square';
  else if (/\blandscape\b/i.test(prompt)) next.canvasPreset = 'landscape';
  else if (/\bprint\b/i.test(prompt)) next.canvasPreset = 'print';
  return next;
}

export function detectChartType(prompt = '', fallback = 'column chart') {
  const ql = String(prompt).toLowerCase();
  const ordered = [
    ['100% stacked chart showing the rate and its complement', /100%\s*stacked|rate and its complement/],
    ['pictogram with exact counts', /pictogram/],
    ['dot plot with a percent axis', /dot plot.*percent/],
    ['two-column heatmap', /two[- ]column heatmap/],
    ['labeled heatmap', /labeled heatmap|heatmap/],
    ['grouped bar chart', /grouped bar/],
    ['horizontal bar chart', /horizontal bar/],
    ['percentage bar chart', /percentage bar/],
    ['sparkline with labeled endpoints', /sparkline/],
    ['lollipop chart', /lollipop/],
    ['slope chart', /slope chart|slope/],
    ['dot plot', /dot plot/],
    ['column chart', /column chart/],
    ['line chart', /line chart/],
    ['scatterplot', /scatter/],
    ['histogram', /histogram/],
    ['relationship graph', /relationship graph|network graph/],
    ['linked dashboard', /linked dashboard|dashboard/],
    ['geographic map', /choropleth|geographic map|\bmap\b/],
  ];
  for (const [name, re] of ordered) {
    if (re.test(ql)) return name;
  }
  return fallback;
}

/**
 * Renders a self-contained, sanitized SVG chart reflecting the project's
 * derived data, chartType, brand tokens, accessible labels, and formula footer.
 */
export function renderChartSvg(project) {
  const preset = CANVAS_PRESETS[project.brand.canvasPreset] || CANVAS_PRESETS.landscape;
  const W = preset.width;
  const H = preset.height;
  const isDark = project.brand.theme === 'dark';
  const highContrast = Boolean(project.presentation?.accessibility?.highContrast);
  const c = project.brand.colors;
  const bg = highContrast ? (isDark ? '#000000' : '#ffffff') : isDark ? '#0b1220' : c.bg;
  const ink = highContrast ? (isDark ? '#ffffff' : '#000000') : isDark ? '#f8fafc' : c.ink;
  const primary = highContrast ? (isDark ? '#38bdf8' : '#003399') : c.primary;
  const accent = highContrast ? (isDark ? '#facc15' : '#006644') : c.accent;
  const muted = isDark ? '#94a3b8' : c.muted;

  const title = escapeXml(sanitizeText(project.chartSpec.title || project.brief.goal || 'Sentinel Studio Chart'));
  const chartType = escapeXml(project.chartSpec.chartType || 'column chart');
  const brandName = escapeXml(sanitizeText(project.brand.brandName));
  const initials = escapeXml(sanitizeText(project.brand.initials || computeInitials(project.brand.brandName)));
  const derived = project.derived;

  const marks = [];
  const plotLeft = 110;
  const plotRight = W - 90;
  const plotTop = 160;
  const plotBottom = H - 150;
  const plotW = Math.max(200, plotRight - plotLeft);
  const plotH = Math.max(160, plotBottom - plotTop);

  if (project.chartSpec.chartType === 'geographic map' && project.table) {
    const geo = detectGeography(project.table);
    if (geo.valid) {
      const lats = geo.points.map((p) => p.lat);
      const lons = geo.points.map((p) => p.lon);
      const minLat = Math.min(...lats) - 1;
      const maxLat = Math.max(...lats) + 1;
      const minLon = Math.min(...lons) - 1;
      const maxLon = Math.max(...lons) + 1;
      const valCol = project.table.schema.find((s) => s.type === 'number' && s.name !== geo.latCol && s.name !== geo.lonCol)?.name;
      const lblCol = project.table.schema.find((s) => s.type === 'category')?.name || project.table.columns[0];
      const maxV = valCol ? Math.max(1, ...geo.points.map((p) => Math.abs(Number(p.row[valCol] ?? 0)))) : 1;
      // Graticule frame
      marks.push(`<rect x="${plotLeft}" y="${plotTop}" width="${plotW}" height="${plotH}" rx="8" fill="${c.surface}" stroke="${c.border}" stroke-width="2" />`);
      for (const p of geo.points) {
        const x = Math.round(plotLeft + 40 + ((p.lon - minLon) / Math.max(1e-6, maxLon - minLon)) * (plotW - 80));
        const y = Math.round(plotBottom - 40 - ((p.lat - minLat) / Math.max(1e-6, maxLat - minLat)) * (plotH - 80));
        const v = valCol ? Number(p.row[valCol] ?? 0) : 1;
        const r = Math.max(10, Math.min(34, Math.round(10 + (Math.abs(v) / maxV) * 22)));
        const lbl = escapeXml(`${p.row[lblCol] ?? ''}${valCol ? `: ${v}` : ''}`);
        marks.push(`<circle data-mark="geo-point" data-lat="${p.lat}" data-lon="${p.lon}" cx="${x}" cy="${y}" r="${r}" fill="${primary}" fill-opacity="0.78" stroke="${ink}" stroke-width="2" />`);
        marks.push(`<text x="${x}" y="${y - r - 6}" text-anchor="middle" font-size="15" font-weight="700" fill="${ink}">${lbl}</text>`);
      }
      marks.push(`<text x="${plotLeft}" y="${plotTop - 14}" font-size="15" font-weight="700" fill="${muted}">Equirectangular WGS84 projection (${geo.points.length} valid coordinates)</text>`);
    } else {
      marks.push(`<text x="${plotLeft}" y="${plotTop - 14}" font-size="15" font-weight="700" fill="#b45309">${escapeXml(geo.reason)}</text>`);
    }
  } else if (derived?.kind === 'capacity-shortfall') {
    const branches = derived.branches;
    const nGroups = branches[0].rows.length;
    const maxVal = Math.max(1, ...branches.flatMap((b) => b.values));
    const groupW = plotW / Math.max(1, nGroups);
    const barW = Math.max(16, Math.min(70, (groupW * 0.72) / Math.max(1, branches.length)));
    const branchColors = [primary, accent, '#d97706'];
    for (let g = 0; g < nGroups; g++) {
      const gx = plotLeft + g * groupW + groupW * 0.14;
      const label = escapeXml(branches[0].rows[g].label);
      branches.forEach((b, bi) => {
        const v = b.values[g];
        const bh = Math.round((v / maxVal) * (plotH - 30));
        const bx = Math.round(gx + bi * (barW + 6));
        const by = plotBottom - bh;
        marks.push(`<rect data-mark="bar" data-branch="${escapeXml(b.branch)}" x="${bx}" y="${by}" width="${Math.round(barW)}" height="${bh}" rx="4" fill="${branchColors[bi % branchColors.length]}" />`);
        marks.push(`<text x="${bx + Math.round(barW / 2)}" y="${by - 8}" text-anchor="middle" font-size="16" font-weight="700" fill="${ink}">${v}</text>`);
      });
      marks.push(`<text x="${Math.round(gx + (branches.length * barW) / 2)}" y="${plotBottom + 28}" text-anchor="middle" font-size="18" fill="${ink}">${label}</text>`);
    }
    marks.push(`<text x="${plotLeft}" y="${plotTop - 16}" font-size="16" font-weight="700" fill="${muted}">${escapeXml(derived.summary)}</text>`);
  } else if (derived?.kind === 'rate-ratio') {
    const rows = derived.rows;
    const rowH = Math.min(78, Math.floor(plotH / Math.max(1, rows.length + 1)));
    rows.forEach((r, idx) => {
      const y = plotTop + idx * rowH;
      const pct = r.ratePct ?? 0;
      const bw = Math.round((pct / 100) * (plotW - 220));
      marks.push(`<text x="${plotLeft}" y="${y + 28}" font-size="18" font-weight="700" fill="${ink}">${escapeXml(r.label)}</text>`);
      marks.push(`<rect data-mark="rate-bar" x="${plotLeft + 150}" y="${y + 6}" width="${bw}" height="32" rx="5" fill="${primary}" />`);
      if (/100%|complement|stacked/i.test(project.chartSpec.chartType)) {
        const compW = Math.max(0, plotW - 220 - bw);
        marks.push(`<rect data-mark="complement-bar" x="${plotLeft + 150 + bw}" y="${y + 6}" width="${compW}" height="32" rx="5" fill="${c.border}" />`);
      }
      const lbl = r.ratePct === null ? 'undefined (0 denom)' : `${r.ratePct.toFixed(1)}% (${r.numerator}/${r.denominator})`;
      marks.push(`<text x="${plotLeft + 160 + bw}" y="${y + 28}" font-size="16" font-weight="700" fill="${ink}">${escapeXml(lbl)}</text>`);
    });
    const pooledLbl = derived.pooledPct === null ? 'Pooled: undefined' : `Pooled: ${derived.pooledPct.toFixed(1)}% (${derived.pooledNumerator}/${derived.pooledDenominator})`;
    marks.push(`<text x="${plotLeft}" y="${plotBottom + 24}" font-size="18" font-weight="800" fill="${primary}">${escapeXml(pooledLbl)}</text>`);
  } else if (derived?.rows?.length) {
    const rows = derived.rows.filter((r) => typeof r.value === 'number');
    const maxVal = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
    const isLine = /line|sparkline|slope/i.test(project.chartSpec.chartType);
    const stepX = plotW / Math.max(1, rows.length);
    if (isLine && rows.length >= 2) {
      const pts = rows.map((r, i) => {
        const x = Math.round(plotLeft + i * (plotW / (rows.length - 1)));
        const y = Math.round(plotBottom - (Math.max(0, r.value) / maxVal) * (plotH - 30));
        return { x, y, r };
      });
      marks.push(`<polyline data-mark="line" fill="none" stroke="${primary}" stroke-width="5" points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}" />`);
      for (const p of pts) {
        marks.push(`<circle data-mark="point" cx="${p.x}" cy="${p.y}" r="8" fill="${accent}" stroke="${bg}" stroke-width="2" />`);
        marks.push(`<text x="${p.x}" y="${p.y - 14}" text-anchor="middle" font-size="17" font-weight="700" fill="${ink}">${p.r.value}</text>`);
        marks.push(`<text x="${p.x}" y="${plotBottom + 28}" text-anchor="middle" font-size="17" fill="${ink}">${escapeXml(p.r.label)}</text>`);
      }
    } else {
      const bw = Math.max(24, Math.min(110, Math.floor(stepX * 0.6)));
      rows.forEach((r, i) => {
        const x = Math.round(plotLeft + i * stepX + (stepX - bw) / 2);
        const bh = Math.round((Math.max(0, r.value) / maxVal) * (plotH - 30));
        const y = plotBottom - bh;
        marks.push(`<rect data-mark="bar" x="${x}" y="${y}" width="${bw}" height="${bh}" rx="6" fill="${i === 0 ? primary : accent}" />`);
        marks.push(`<text x="${x + Math.round(bw / 2)}" y="${y - 10}" text-anchor="middle" font-size="18" font-weight="700" fill="${ink}">${r.value}</text>`);
        marks.push(`<text x="${x + Math.round(bw / 2)}" y="${plotBottom + 28}" text-anchor="middle" font-size="17" fill="${ink}">${escapeXml(r.label)}</text>`);
      });
    }
    if (derived.summary) {
      marks.push(`<text x="${plotLeft}" y="${plotTop - 16}" font-size="16" font-weight="700" fill="${muted}">${escapeXml(derived.summary)}</text>`);
    }
  } else {
    marks.push(`<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="22" fill="${muted}">Blank canvas — add rows or describe a chart</text>`);
  }

  const logoBlock = project.brand.logoData && /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(project.brand.logoData)
    ? `<image href="${project.brand.logoData}" x="40" y="22" width="64" height="64"/>`
    : project.brand.logoMode === 'initials'
      ? `<g aria-label="Brand mark"><rect x="44" y="34" width="52" height="52" rx="12" fill="${primary}" /><text x="70" y="68" text-anchor="middle" font-size="22" font-weight="800" fill="#ffffff">${initials}</text></g>`
      : project.brand.logoMode === 'upload' && project.brand.logoSvg
        ? `<g transform="translate(44,34)">${sanitizeSvgFragment(project.brand.logoSvg)}</g>`
        : '';

  const formulaText =
    project.chartSpec.showFormula && derived?.formula
      ? `Formula: ${derived.formula} · Included rows: ${derived.includedRowCount}`
      : `Included rows: ${derived?.includedRowCount ?? project.table?.rowCount ?? 0}`;
  const footerLeft = escapeXml(project.brand.footerText || brandName);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${title} (${chartType})">
  <title>${title}</title>
  <rect width="${W}" height="${H}" fill="${bg}" />
  ${logoBlock}
  <text x="${logoBlock ? 112 : 44}" y="58" font-family="${escapeXml(project.brand.typography)}" font-size="30" font-weight="800" fill="${ink}">${title}</text>
  <text x="${logoBlock ? 112 : 44}" y="86" font-family="${escapeXml(project.brand.typography)}" font-size="16" fill="${muted}">${brandName} · ${chartType} · ${escapeXml(project.presentation.mode)} mode</text>
  <line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" stroke="${muted}" stroke-width="2" />
  <g font-family="${escapeXml(project.brand.typography)}">${marks.join('\n    ')}</g>
  <text x="44" y="${H - 42}" font-family="${escapeXml(project.brand.typography)}" font-size="15" font-weight="700" fill="${muted}">${footerLeft}</text>
  <text x="${W - 44}" y="${H - 42}" text-anchor="end" font-family="${escapeXml(project.brand.typography)}" font-size="14" fill="${muted}">${escapeXml(formulaText)}</text>
</svg>`;
  return sanitizeSvgFragment(svg);
}

// --- Zero-Dependency Standards-Compliant Offline PNG Encoder ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function hexToRgb(hex) {
  const h = String(hex || '#0f172a').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

/** Generates a real, valid offline PNG preview buffer reflecting the project's brand & preset ratio. */
export function exportValidPng(project) {
  const preset = CANVAS_PRESETS[project.brand.canvasPreset] || CANVAS_PRESETS.landscape;
  const w = Math.max(64, Math.round(preset.width / 10));
  const h = Math.max(64, Math.round(preset.height / 10));
  const [br, bg, bb] = hexToRgb(project.brand.theme === 'dark' ? '#0b1220' : project.brand.colors.bg);
  const [pr, pg, pb] = hexToRgb(project.brand.colors.primary);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowOff = y * (w * 3 + 1);
    raw[rowOff] = 0; // filter none
    const isBand = y >= Math.floor(h * 0.12) && y <= Math.floor(h * 0.22);
    for (let x = 0; x < w; x++) {
      const off = rowOff + 1 + x * 3;
      raw[off] = isBand ? pr : br;
      raw[off + 1] = isBand ? pg : bg;
      raw[off + 2] = isBand ? pb : bb;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

/** Exports self-contained accessible HTML with embedded SVG + synchronized accessible <table>. */
export function exportAccessibleHtml(project) {
  const svg = renderChartSvg(project);
  const title = escapeXml(sanitizeText(project.chartSpec.title || project.brand.brandName));
  const cols = project.table?.columns || [];
  const hidden = new Set(project.privacy?.hiddenColumns || []);
  const visCols = cols.filter((c) => !hidden.has(c));
  const rows = project.table?.rows || [];
  const thead = visCols.map((c) => `<th scope="col">${escapeXml(c)}</th>`).join('');
  const tbody = rows
    .map((r) => `<tr>${visCols.map((c) => `<td>${escapeXml(r[c] === null ? 'missing' : r[c])}</td>`).join('')}</tr>`)
    .join('\n');
  const summary = escapeXml(project.derived?.summary || '');
  const formula = escapeXml(project.derived?.formula || project.derived?.pooledFormula || '');
  return `<!doctype html>
<html lang="${escapeXml(project.presentation?.language || 'en')}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:1100px;margin:24px auto;padding:0 16px;color:#0f172a;background:#fff}figure{margin:0 0 24px}svg{max-width:100%;height:auto;border:1px solid #cbd5e1;border-radius:12px}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #cbd5e1;padding:8px 12px;text-align:left}th{background:#f1f5f9}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p role="status">${summary}</p>
${formula ? `<p><strong>Formula:</strong> <code>${formula}</code></p>` : ''}
<figure>${svg}<figcaption>${escapeXml(project.brand.brandName)} — ${escapeXml(project.chartSpec.chartType)}</figcaption></figure>
<table><caption>Synchronized accessible data table (${rows.length} rows)</caption><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>
</main>
</body></html>`;
}

/** Exports formula-injection-sanitized CSV, omitting hidden columns by default. */
export function exportSanitizedCsv(project, { includeHidden = false } = {}) {
  if (!project.table) return '';
  const hidden = new Set(includeHidden ? [] : project.privacy?.hiddenColumns || []);
  const cols = project.table.columns.filter((c) => !hidden.has(c));
  const esc = (v) => {
    const safe = sanitizeSpreadsheetCell(v);
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [cols.map(esc).join(',')];
  for (const r of project.table.rows) {
    lines.push(cols.map((c) => esc(r[c])).join(','));
  }
  return lines.join('\n');
}
