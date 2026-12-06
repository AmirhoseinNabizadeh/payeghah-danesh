import { DatabaseSync } from 'node:sqlite';

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS records (
      key TEXT PRIMARY KEY NOT NULL,
      data TEXT NOT NULL,
      version INTEGER NOT NULL
    )
  `);
  const read = db.prepare('SELECT data, version FROM records WHERE key = ?');
  const insert = db.prepare('INSERT INTO records (key, data, version) VALUES (?, ?, 1) ON CONFLICT(key) DO NOTHING');
  const update = db.prepare('UPDATE records SET data = ?, version = version + 1 WHERE key = ? AND version = ?');

  return {
    get(key) {
      const row = read.get(key);
      return row ? JSON.parse(row.data) : null;
    },
    getWithMetadata(key) {
      const row = read.get(key);
      return row ? { data: JSON.parse(row.data), etag: row.version } : null;
    },
    setJSON(key, data, condition) {
      const encoded = JSON.stringify(data);
      const result = condition.onlyIfNew ? insert.run(key, encoded) : update.run(encoded, key, condition.onlyIfMatch);
      return { modified: result.changes === 1 };
    },
  };
}
