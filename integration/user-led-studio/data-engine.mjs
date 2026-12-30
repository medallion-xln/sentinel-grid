/**
 * Sentinel Studio — Local User-Data Engine (v1.0.0)
 * ==================================================
 * Zero-dependency on-device table parser, schema profiler, sanitizer,
 * and provenance-tracked derived calculation engine.
 *
 * Design invariants:
 *   - Treats all uploaded/pasted file contents strictly as DATA (never instructions/code)
 *   - Preserves original rows immutably; logs every edit
 *   - Distinguishes missing (null), zero (0), negative, duplicate, disputed, estimated
 *   - Guards zero denominators (never emits NaN/Infinity)
 *   - Sanitizes CSV/spreadsheet formula injection and SVG/HTML XSS
 */
const browser = typeof window !== 'undefined';
const {sha256} = browser ? await import('./public/noble/sha2.js') : {};
const {createHash} = browser ? {} : await import('node:crypto');
const {inflateRawSync} = browser ? {} : await import('node:zlib');

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** Neutralizes spreadsheet formula injection on CSV/table export. */
export function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (FORMULA_PREFIX.test(str) && !/^-?\d+(\.\d+)?%?$/.test(str.trim())) {
    return `'${str}`;
  }
  return str;
}

/** Strips script/event/javascript: vectors from untrusted text or SVG fragments. */
export function sanitizeText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/\bon[a-z]+\s*=/gi, '')
    .trim();
}

export function sanitizeSvgFragment(svg) {
  return String(svg || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function hashData(value) {
  if (browser) return Array.from(sha256(new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))), b => b.toString(16).padStart(2,'0')).join('');
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
}

function parseCsvLine(line, delimiter = ',') {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/** Coerces a raw cell value while preserving missing vs zero vs negative vs estimated/disputed. */
export function classifyCell(raw) {
  if (raw === null || raw === undefined) return { value: null, kind: 'missing' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { value: null, kind: 'missing' };
    return { value: raw, kind: raw === 0 ? 'zero' : raw < 0 ? 'negative' : 'observation' };
  }
  const s = String(raw).trim();
  if (!s || /^(na|n\/a|null|none|-|--|\?)$/i.test(s)) return { value: null, kind: 'missing' };
  const isEstimated = /^~|\(est\.?\)|\bestimated\b/i.test(s);
  const isDisputed = /\bdisputed\b|\bconflict\b|\*$/i.test(s);
  const cleaned = s.replace(/^~/, '').replace(/\(est\.?\)|estimated|disputed|conflict|\*$/gi, '').replace(/[$,%\s,]/g, '');
  if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    const kind = isDisputed ? 'disputed' : isEstimated ? 'estimated' : n === 0 ? 'zero' : n < 0 ? 'negative' : 'observation';
    return { value: n, kind, hasPercent: s.includes('%') };
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s) || /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(s)) {
    return { value: sanitizeText(s), kind: isDisputed ? 'disputed' : 'date' };
  }
  return { value: sanitizeText(s), kind: isDisputed ? 'disputed' : isEstimated ? 'estimated' : 'text' };
}

/**
 * Parses CSV, TSV, JSON array, or already-structured rows locally.
 * Returns immutable originalRows + typed rows + rich column diagnostics.
 */
export function parseUserTable(input, { sourceName = 'pasted-table' } = {}) {
  let rawRows = [];
  if (Array.isArray(input)) {
    rawRows = input.map((r) => (r && typeof r === 'object' ? { ...r } : {}));
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      rawRows = [];
    } else if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      rawRows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.rows) ? parsed.rows : [parsed];
    } else {
      const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length >= 2) {
        const delim = lines[0].includes('\t') ? '\t' : lines[0].includes('|') ? '|' : ',';
        const headers = parseCsvLine(lines[0], delim).filter((h) => h.length > 0);
        const startIdx = lines[1].replace(/[\s|\-:]/g, '').length === 0 ? 2 : 1;
        for (let i = startIdx; i < lines.length; i++) {
          const vals = parseCsvLine(lines[i], delim);
          const obj = {};
          headers.forEach((h, idx) => {
            obj[sanitizeText(h)] = vals[idx] ?? '';
          });
          rawRows.push(obj);
        }
      }
    }
  }

  const columns = Array.from(new Set(rawRows.flatMap((r) => Object.keys(r))));
  const typedRows = [];
  const cellKinds = [];
  const colStats = Object.fromEntries(
    columns.map((c) => [
      c,
      { name: c, type: 'unknown', missing: 0, zeros: 0, negatives: 0, estimated: 0, disputed: 0, uniqueValues: new Set(), duplicates: 0 },
    ]),
  );

  for (let rIdx = 0; rIdx < rawRows.length; rIdx++) {
    const src = rawRows[rIdx];
    const row = {};
    const kinds = {};
    for (const c of columns) {
      const info = classifyCell(src[c]);
      row[c] = info.value;
      kinds[c] = info.kind;
      const st = colStats[c];
      if (info.kind === 'missing') st.missing += 1;
      if (info.kind === 'zero') st.zeros += 1;
      if (info.kind === 'negative') st.negatives += 1;
      if (info.kind === 'estimated') st.estimated += 1;
      if (info.kind === 'disputed') st.disputed += 1;
      if (info.value !== null) {
        const key = String(info.value);
        if (st.uniqueValues.has(key)) st.duplicates += 1;
        st.uniqueValues.add(key);
      }
    }
    typedRows.push(row);
    cellKinds.push(kinds);
  }

  const schema = columns.map((c) => {
    const st = colStats[c];
    const nonNull = typedRows.map((r) => r[c]).filter((v) => v !== null);
    const numCount = nonNull.filter((v) => typeof v === 'number').length;
    const dateCount = cellKinds.filter((k) => k[c] === 'date').length;
    const type =
      nonNull.length === 0
        ? 'empty'
        : numCount === nonNull.length
          ? 'number'
          : dateCount >= nonNull.length * 0.7
            ? 'date'
            : 'category';
    return {
      name: c,
      type,
      rowCount: typedRows.length,
      missing: st.missing,
      zeros: st.zeros,
      negatives: st.negatives,
      estimated: st.estimated,
      disputed: st.disputed,
      duplicates: st.duplicates,
      uniqueCount: st.uniqueValues.size,
    };
  });

  const duplicateKeys = schema.filter((s) => (s.type === 'date' || s.type === 'category') && s.duplicates > 0).map((s) => s.name);
  const warnings = [];
  for (const s of schema) {
    if (s.missing > 0) warnings.push(`Column "${s.name}" has ${s.missing} missing value(s).`);
    if (s.negatives > 0) warnings.push(`Column "${s.name}" has ${s.negatives} negative value(s).`);
    if (s.estimated > 0) warnings.push(`Column "${s.name}" has ${s.estimated} estimated value(s).`);
    if (s.disputed > 0) warnings.push(`Column "${s.name}" has ${s.disputed} disputed value(s).`);
    if ((s.type === 'date' || s.name.toLowerCase().includes('date')) && s.duplicates > 0) {
      warnings.push(`Column "${s.name}" has ${s.duplicates} duplicate date/period entry(ies).`);
    }
  }

  return Object.freeze({
    sourceName: sanitizeText(sourceName),
    sourceHash: hashData(rawRows),
    rowCount: typedRows.length,
    columns,
    schema,
    duplicateKeys,
    warnings,
    originalRows: Object.freeze(rawRows.map((r) => Object.freeze({ ...r }))),
    rows: typedRows,
    cellKinds,
  });
}

/**
 * General-purpose, provenance-tracked calculation primitives.
 * Every derived metric includes its exact formula, included row count, and source row indices.
 */
export function computeDerivedMetrics(table, { prompt = '', followUp = '' } = {}) {
  const combined = `${prompt} ${followUp}`.toLowerCase();
  const numCols = table.schema.filter((s) => s.type === 'number').map((s) => s.name);
  const catCols = table.schema.filter((s) => s.type === 'category' || s.type === 'date').map((s) => s.name);
  const labelCol = catCols[0] || table.columns[0] || 'row';
  const rows = table.rows;
  const sourceIndices = rows.map((_, i) => i);

  // 1. Capacity-shortfall & shock simulation (demand + capacity columns)
  const demandCol = numCols.find((c) => /demand|workload|need|request|load|orders|volume/i.test(c) && !/cap|fill|avail|supply/i.test(c));
  const capCol = numCols.find((c) => /capacity|cap\b|supply|limit|available|slots/i.test(c));
  if (demandCol && capCol && /shortfall|unmet|shock|increase|capacity|workload/i.test(combined)) {
    const shockMatch = prompt.toLowerCase().match(/(\d+(?:\.\d+)?)\s*%/)
      || combined.match(/(\d+(?:\.\d+)?)\s*%\s*(?:increase|jump|rise|surge|shock|higher|larger|more)/i);
    const capMatch = followUp.toLowerCase().match(/(\d+(?:\.\d+)?)\s*%/);
    const shockPct = shockMatch ? Number(shockMatch[1]) / 100 : 0;
    const capPct = capMatch ? Number(capMatch[1]) / 100 : 0;

    const roundSmart = (v) => Number(v.toFixed(4));
    const calcBranch = (dMult, cMult, branchLabel) => {
      const perRow = rows.map((r, idx) => {
        const d = Number(r[demandCol] ?? 0) * dMult;
        const c = Number(r[capCol] ?? 0) * cMult;
        const sf = roundSmart(Math.max(0, d - c));
        return {
          label: String(r[labelCol] ?? `Row ${idx + 1}`),
          demand: roundSmart(d),
          capacity: roundSmart(c),
          shortfall: sf,
          sourceRow: idx,
        };
      });
      const total = roundSmart(perRow.reduce((a, b) => a + b.shortfall, 0));
      return {
        branch: branchLabel,
        values: perRow.map((x) => x.shortfall),
        total,
        rows: perRow,
        formula: `max(0, ${demandCol} * ${dMult} - ${capCol} * ${cMult})`,
      };
    };

    const original = calcBranch(1, 1, 'Original');
    const branches = [original];
    if (shockPct > 0) branches.push(calcBranch(1 + shockPct, 1, `Shock (+${Math.round(shockPct * 100)}%)`));
    if (capPct > 0) branches.push(calcBranch(1 + shockPct, 1 + capPct, `Extra capacity (+${Math.round(capPct * 100)}%)`));

    return {
      kind: 'capacity-shortfall',
      labelCol,
      demandCol,
      capCol,
      assumptions: [
        'Each group has independent fixed capacity.',
        'Single period; no transfers or carryover between groups.',
        shockPct > 0 ? `Demand shock applied uniformly: +${Math.round(shockPct * 100)}%.` : 'Baseline demand (0% shock).',
        ...(capPct > 0 ? [`Capacity boost applied uniformly: +${Math.round(capPct * 100)}%.`] : []),
      ],
      branches,
      includedRowCount: rows.length,
      sourceRows: sourceIndices,
      summary: branches.map((b) => `${b.branch} [${b.values.join(', ')}] = ${b.total}`).join('; '),
    };
  }

  // 2. Ratio / Rate + Pooled Rate (two numeric columns with numerator/denominator semantics)
  if (numCols.length >= 2 && /divided by|rate|fulfillment|percent|%|ratio|share|conversion|completion|yield|on[- ]time|pass/i.test(combined)) {
    // Identify numerator and denominator (smaller-or-equal column is numerator; or explicit "A divided by B")
    let numCol = numCols[0];
    let denCol = numCols[1];
    const divMatch = combined.match(/use\s+([a-z0-9 _-]+?)\s+divided by\s+([a-z0-9 _-]+?)(?:[.,]|$)/i);
    if (divMatch) {
      const a = divMatch[1].trim().toLowerCase();
      const b = divMatch[2].trim().toLowerCase();
      const foundA = numCols.find((c) => c.toLowerCase() === a || c.toLowerCase().includes(a));
      const foundB = numCols.find((c) => c.toLowerCase() === b || c.toLowerCase().includes(b));
      if (foundA && foundB && foundA !== foundB) {
        numCol = foundA;
        denCol = foundB;
      }
    } else {
      const sum0 = rows.reduce((a, r) => a + Math.abs(Number(r[numCols[0]] ?? 0)), 0);
      const sum1 = rows.reduce((a, r) => a + Math.abs(Number(r[numCols[1]] ?? 0)), 0);
      if (sum0 > sum1) {
        numCol = numCols[1];
        denCol = numCols[0];
      }
    }

    let sumNum = 0;
    let sumDen = 0;
    const warnings = [];
    const perRow = rows.map((r, idx) => {
      const n = r[numCol];
      const d = r[denCol];
      if (n === null || d === null) {
        warnings.push(`Row ${idx + 1} (${r[labelCol]}): missing numerator or denominator.`);
        return { label: String(r[labelCol] ?? `Row ${idx + 1}`), numerator: n, denominator: d, ratePct: null, complementPct: null, zeroDenominator: false, sourceRow: idx };
      }
      if (d === 0) {
        warnings.push(`Row ${idx + 1} (${r[labelCol]}): zero denominator (${denCol} = 0); rate undefined.`);
        return { label: String(r[labelCol] ?? `Row ${idx + 1}`), numerator: n, denominator: d, ratePct: null, complementPct: null, zeroDenominator: true, sourceRow: idx };
      }
      sumNum += n;
      sumDen += d;
      const pct = Number(((n / d) * 100).toFixed(1));
      return {
        label: String(r[labelCol] ?? `Row ${idx + 1}`),
        numerator: n,
        denominator: d,
        ratePct: pct,
        complementPct: Number((100 - pct).toFixed(1)),
        zeroDenominator: false,
        sourceRow: idx,
      };
    });

    const pooledPct = sumDen === 0 ? null : Number(((sumNum / sumDen) * 100).toFixed(1));
    return {
      kind: 'rate-ratio',
      labelCol,
      numCol,
      denCol,
      formula: `(${numCol} / ${denCol}) * 100`,
      pooledFormula: `(sum(${numCol}) / sum(${denCol})) * 100 = (${sumNum} / ${sumDen}) * 100`,
      rows: perRow,
      pooledPct,
      pooledNumerator: sumNum,
      pooledDenominator: sumDen,
      warnings,
      includedRowCount: perRow.filter((r) => r.ratePct !== null).length,
      sourceRows: sourceIndices,
      summary:
        perRow.map((r) => `${r.label} ${r.ratePct === null ? 'undefined' : r.ratePct.toFixed(1) + '%'}`).join(', ') +
        (pooledPct === null ? '. Pooled undefined (zero denominator).' : `. Pooled ${pooledPct.toFixed(1)}%.`),
    };
  }

  // 3. Single-series period delta OR sorted ranking
  const valCol = numCols[0];
  if (!valCol) {
    return {
      kind: 'no-numeric-column',
      labelCol,
      warnings: ['No numeric column detected; displaying descriptive table only.'],
      includedRowCount: rows.length,
      sourceRows: sourceIndices,
      summary: `${rows.length} rows inspected; no numeric metric column available.`,
    };
  }

  const series = rows.map((r, idx) => ({
    label: String(r[labelCol] ?? `Row ${idx + 1}`),
    value: r[valCol],
    kind: table.cellKinds[idx]?.[valCol] ?? 'observation',
    sourceRow: idx,
  }));
  const valid = series.filter((x) => typeof x.value === 'number');
  const wantsSortDesc = /sort.*biggest|biggest to smallest|descending|highest to lowest|most popular|rank|top|largest/i.test(combined);
  const wantsSortAsc = /smallest to biggest|ascending|lowest to highest/i.test(combined);
  const wantsPeriodDelta = /first to last|keep the periods in order|trend|change from|across.*shift|over time|period/i.test(combined) && !wantsSortDesc;

  if (wantsPeriodDelta && valid.length >= 2) {
    const first = valid[0];
    const last = valid[valid.length - 1];
    const delta = Number((last.value - first.value).toFixed(4));
    const sign = delta > 0 ? '+' : '';
    return {
      kind: 'period-delta',
      labelCol,
      valCol,
      formula: `${last.label} (${valCol}) - ${first.label} (${valCol}) = ${last.value} - ${first.value}`,
      rows: series,
      first,
      last,
      delta,
      includedRowCount: valid.length,
      sourceRows: sourceIndices,
      summary: `${first.label} to ${last.label} changes by ${sign}${delta} ${valCol}.`,
    };
  }

  const ordered = wantsSortDesc
    ? [...valid].sort((a, b) => b.value - a.value)
    : wantsSortAsc
      ? [...valid].sort((a, b) => a.value - b.value)
      : [...valid];
  const leader = [...valid].sort((a, b) => b.value - a.value)[0] || null;
  return {
    kind: wantsSortDesc || wantsSortAsc ? 'ranked-series' : 'descriptive-series',
    labelCol,
    valCol,
    sortOrder: wantsSortDesc ? 'desc' : wantsSortAsc ? 'asc' : 'source',
    formula: `Observed ${valCol} per ${labelCol} (${wantsSortDesc ? 'sorted descending' : wantsSortAsc ? 'sorted ascending' : 'source order'})`,
    rows: ordered,
    leader,
    includedRowCount: valid.length,
    sourceRows: sourceIndices,
    summary: leader
      ? `${leader.label} leads with ${leader.value}. Values [${ordered.map((x) => x.value).join(', ')}].`
      : 'No valid numeric values.',
  };
}

/** Detects valid WGS84 latitude/longitude columns for geographic map projection. */
export function detectGeography(table) {
  if (!table || !table.rows?.length) return { valid: false, reason: 'No rows available for geographic projection.' };
  const cols = table.columns;
  const latCol = cols.find((c) => /^(lat|latitude)$/i.test(c));
  const lonCol = cols.find((c) => /^(lon|lng|long|longitude)$/i.test(c));
  if (!latCol || !lonCol) {
    return { valid: false, reason: 'Missing valid latitude/longitude columns; falling back to labeled bar/table view.' };
  }
  const points = [];
  for (let i = 0; i < table.rows.length; i++) {
    const lat = table.rows[i][latCol];
    const lon = table.rows[i][lonCol];
    if (typeof lat === 'number' && typeof lon === 'number' && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      points.push({ rowIndex: i, lat, lon, row: table.rows[i] });
    }
  }
  if (!points.length) {
    return { valid: false, reason: 'No valid WGS84 coordinates in [-90..90, -180..180].' };
  }
  return { valid: true, latCol, lonCol, points };
}

function readZipEntries(buf) {
  const entries = new Map();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return entries;
  const cdCount = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < cdCount && pos + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) entries.set(name, raw);
    else if (method === 8 && inflateRawSync) entries.set(name, inflateRawSync(raw));
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/**
 * Local, on-device binary fact extractor for XLSX, PDF, PNG images, and MP4/WebM media.
 * Extracts facts with source locations, flags uncertain values for confirmation,
 * and treats all embedded text strictly as data (never instructions).
 */
export function extractBinaryFileFacts(buffer, filename = 'upload.bin') {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const ext = String(filename).toLowerCase().split('.').pop();
  const digest = createHash ? createHash('sha256').update(buf).digest('hex') : hashData(buf.toString('latin1'));

  if (ext === 'xlsx') {
    const entries = readZipEntries(buf);
    const sheetXml = entries.get('xl/worksheets/sheet1.xml')?.toString('utf8');
    if (!sheetXml) {
      return { ok: false, kind: 'xlsx', filename: sanitizeText(filename), sha256: digest, message: 'XLSX worksheet extraction unavailable; please paste a table.' };
    }
    const ssXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') || '';
    const sharedStrings = [...ssXml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => sanitizeText(m[1]));
    const grid = [];
    for (const rowM of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const cM of rowM[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cM[1], body = cM[2];
        const vM = body.match(/<v>([\s\S]*?)<\/v>/);
        const tM = body.match(/<t[^>]*>([\s\S]*?)<\/t>/);
        let val = '';
        if (/t="s"/.test(attrs) && vM) val = sharedStrings[Number(vM[1])] ?? '';
        else if (/t="inlineStr"/.test(attrs) && tM) val = sanitizeText(tM[1]);
        else if (vM) val = sanitizeText(vM[1]);
        cells.push(val);
      }
      if (cells.length) grid.push(cells);
    }
    if (grid.length < 2) {
      return { ok: false, kind: 'xlsx', filename: sanitizeText(filename), sha256: digest, message: 'No header+data rows found in sheet1; please paste a table.' };
    }
    const headers = grid[0];
    const rows = grid.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
    const table = parseUserTable(rows, { sourceName: `${filename}#sheet1` });
    return {
      ok: true, kind: 'xlsx', filename: sanitizeText(filename), sha256: digest,
      sourceLocation: 'sheet1!A1', requiresConfirmation: false, table,
      facts: [{ location: 'sheet1!A1', summary: `Parsed ${table.rowCount} rows × ${table.columns.length} columns locally.`, uncertain: false }],
    };
  }

  if (ext === 'pdf' && buf.subarray(0, 4).toString('ascii') === '%PDF') {
    const rawStr = buf.toString('latin1');
    const snippets = [...rawStr.matchAll(/\(([^()]{2,200})\)\s*Tj/g)].map((m) => sanitizeText(m[1])).filter(Boolean);
    if (!snippets.length) {
      return { ok: false, kind: 'pdf', filename: sanitizeText(filename), sha256: digest, requiresConfirmation: true, message: 'PDF appears scanned or compressed; use on-device PDF.js in browser or paste a table.' };
    }
    return {
      ok: true, kind: 'pdf', filename: sanitizeText(filename), sha256: digest, requiresConfirmation: true,
      facts: snippets.slice(0, 20).map((text, idx) => ({ location: `page 1 · text-run ${idx + 1}`, value: text, uncertain: true })),
    };
  }

  if (ext === 'png' && buf.length >= 24 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return {
      ok: true, kind: 'image', filename: sanitizeText(filename), sha256: digest, requiresConfirmation: true,
      facts: [{ location: 'IHDR@16..24', value: `${width}×${height} px PNG (${buf.length} bytes)`, uncertain: false }],
    };
  }

  if (ext === 'mp4' || ext === 'webm') {
    const hasFtyp = buf.subarray(4, 8).toString('ascii') === 'ftyp';
    const hasEbml = buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    return {
      ok: hasFtyp || hasEbml, kind: 'video', filename: sanitizeText(filename), sha256: digest, requiresConfirmation: true,
      facts: hasFtyp || hasEbml ? [{ location: 'container-header@0..8', value: `${ext.toUpperCase()} video container (${buf.length} bytes)`, uncertain: true }] : [],
      message: hasFtyp || hasEbml ? 'Video container verified locally; confirm extracted facts or paste a table.' : 'Unrecognized video header; please paste a table.',
    };
  }

  return { ok: false, kind: 'unsupported', filename: sanitizeText(filename), sha256: digest, message: `Binary extraction for .${sanitizeText(ext)} is unavailable; please paste a CSV or JSON table.` };
}
