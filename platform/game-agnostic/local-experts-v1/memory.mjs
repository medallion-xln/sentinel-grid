import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { load } from 'sqlite-vec';
import { sha256 } from '../src/core/determinism.js';
import { embed, registry } from './models.mjs';

const home = join(homedir(), '.sentinel-grid');
function vector(values) {
  if (!Array.isArray(values) || !values.length || !values.every(Number.isFinite))
    throw Error('Invalid embedding');
  return Buffer.from(Float32Array.from(values).buffer);
}

// One store per development project. Authoritative evidence survives index changes.
export function openMemory({ directory = home, encoder = embed, digest = registry.alexandria.digest } = {}) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'alexandria.sqlite');
  const db = new DatabaseSync(path, { allowExtension: true });
  chmodSync(path, 0o600);
  load(db);
  db.enableLoadExtension(false);
  db.exec(`
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS evidence(
      id TEXT PRIMARY KEY, summary TEXT NOT NULL, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS embeddings(
      id TEXT REFERENCES evidence(id), digest TEXT, data BLOB NOT NULL, PRIMARY KEY(id,digest));
  `);
  const insert = db.prepare('INSERT OR IGNORE INTO evidence VALUES(?,?,?)');
  const index = db.prepare('INSERT OR IGNORE INTO embeddings VALUES(?,?,?)');
  async function reindex() {
    const missing = db.prepare(`SELECT id,summary FROM evidence WHERE NOT EXISTS
      (SELECT 1 FROM embeddings WHERE embeddings.id=evidence.id AND digest=?) ORDER BY id LIMIT 16`);
    let count = 0;
    for (;;) {
      const rows = missing.all(digest);
      if (!rows.length) return count;
      const batch = await encoder(rows.map(row => row.summary));
      for (const [i, row] of rows.entries())
        count += Number(index.run(row.id, digest, vector(batch[i])).changes);
    }
  }
  return {
    async remember(summary, evidence) {
      if (typeof summary !== 'string' || !summary.trim() || Buffer.byteLength(summary) > 2000)
        throw Error('Invalid memory summary');
      const record = JSON.stringify(evidence);
      const id = sha256({ summary, evidence: JSON.parse(record) });
      insert.run(id, summary, record);
      await reindex();
      return id;
    },
    async find(query, limit = 5) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 50 || typeof query !== 'string' || !query.trim())
        throw Error('Invalid memory query');
      const [q] = await encoder(['Instruct: Retrieve relevant Sentinel Grid development evidence\nQuery: ' + query]);
      return db.prepare(`SELECT id,summary,record,vec_distance_cosine(data,?) AS distance
        FROM embeddings JOIN evidence USING(id) WHERE digest=? ORDER BY distance,id LIMIT ?`)
        .all(vector(q), digest, limit).map(({ record, ...row }) => ({ ...row, evidence: JSON.parse(record) }));
    },
    reindex,
    close: () => db.close(),
  };
}
