import { DatabaseSync } from 'node:sqlite';
import { maxArticleMediaBytes } from './media.mjs';

const maxSiteMediaBytes = 250 * 1024 * 1024;

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS records (
      key TEXT PRIMARY KEY NOT NULL,
      data TEXT NOT NULL,
      version INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media_files (
      id TEXT PRIMARY KEY NOT NULL,
      article_id TEXT NOT NULL,
      type TEXT NOT NULL,
      data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS media_files_article ON media_files(article_id);
  `);
  const read = db.prepare('SELECT data, version FROM records WHERE key = ?');
  const insert = db.prepare('INSERT INTO records (key, data, version) SELECT ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM records WHERE key = ?) ON CONFLICT(key) DO NOTHING');
  const update = db.prepare('UPDATE records SET data = ?, version = version + 1 WHERE key = ? AND version = ? AND NOT EXISTS (SELECT 1 FROM records WHERE key = ?)');
  const findFile = db.prepare('SELECT type, data FROM media_files WHERE id = ?');
  const listFiles = db.prepare('SELECT id, length(data) AS size FROM media_files WHERE article_id = ?');
  const totalBytes = db.prepare('SELECT COALESCE(SUM(length(data)), 0) AS size FROM media_files');
  const addFile = db.prepare('INSERT INTO media_files (id, article_id, type, data) VALUES (?, ?, ?, ?)');
  const removeFile = db.prepare('DELETE FROM media_files WHERE id = ? AND article_id = ?');
  const removeRecord = db.prepare('DELETE FROM records WHERE key = ?');

  function write(key, data, condition) {
    const guard = condition.unlessExists ?? null;
    const result = condition.onlyIfNew ? insert.run(key, data, guard) : update.run(data, key, condition.onlyIfMatch, guard);
    return { modified: result.changes === 1 };
  }

  return {
    get(key) {
      const row = read.get(key);
      return row ? JSON.parse(row.data) : null;
    },
    getWithMetadata(key) {
      const row = read.get(key);
      return row ? { data: JSON.parse(row.data), etag: row.version } : null;
    },
    getMedia(id) {
      return findFile.get(id);
    },
    setJSON(key, data, condition, files) {
      const encoded = JSON.stringify(data);
      if (!files) return write(key, encoded, condition);
      db.exec('BEGIN IMMEDIATE');
      try {
        const { articleId, keep, uploads, purge = false } = files;
        const current = listFiles.all(articleId);
        // A remaining article or revision may still link to an uploaded file.
        const removed = current.filter(file => !keep.has(file.id) && !(purge && encoded.includes(file.id)));
        const removedBytes = removed.reduce((total, file) => total + file.size, 0);
        const addedBytes = uploads.reduce((total, file) => total + file.data.length, 0);
        const articleBytes = current.reduce((total, file) => total + file.size, 0) - removedBytes + addedBytes;
        if (articleBytes > maxArticleMediaBytes || (addedBytes > removedBytes && totalBytes.get().size - removedBytes + addedBytes > maxSiteMediaBytes)) {
          db.exec('ROLLBACK');
          return { modified: false, full: true };
        }
        const result = write(key, encoded, condition);
        if (result.modified) {
          for (const file of removed) removeFile.run(file.id, articleId);
          for (const file of uploads) addFile.run(file.id, articleId, file.type, file.data);
          if (purge) {
            removeRecord.run('review:' + articleId);
            insert.run('purged-article:' + articleId, 'true', null);
          }
        }
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
